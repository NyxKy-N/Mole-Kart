interface Asset { path: string; bytes: number }
interface Pack { revision: string; assets: Asset[] }
interface CourseManifest { shared: Pack; courses: Record<string, Pack> }

const prefix = 'kart-offline:';

export class OfflineCourses {
  private readonly base = new URL('.', document.baseURI);
  private readonly marker = new URL('offline-pack-complete', this.base).href;
  private manifest?: Promise<CourseManifest>;
  public supported = import.meta.env.PROD && 'caches' in window && 'serviceWorker' in navigator;

  private async getPacks(id: string) {
    this.manifest ??= fetch(new URL('assets/offline-courses.json', this.base)).then(response => {
      if (!response.ok) throw new Error('Offline course manifest unavailable');
      return response.json() as Promise<CourseManifest>;
    }).catch(error => {
      this.manifest = undefined;
      throw error;
    });
    const manifest = await this.manifest;
    const course = manifest.courses[id];
    if (!course) throw new Error('No offline pack for this course');
    return [{ name: 'shared', pack: manifest.shared }, { name: id, pack: course }];
  }

  private key(name: string, pack: Pack): string { return `${prefix}${name}:${pack.revision}`; }

  private async missing(name: string, pack: Pack): Promise<Asset[]> {
    const key = this.key(name, pack);
    if (!await caches.has(key)) return pack.assets;
    const cache = await caches.open(key);
    if (await cache.match(this.marker)) return [];
    const present = new Set((await cache.keys()).map(request => request.url));
    return pack.assets.filter(asset => !present.has(new URL(asset.path, this.base).href));
  }

  async status(id: string): Promise<{ installed: boolean; bytes: number }> {
    const packs = await this.getPacks(id);
    let bytes = 0;
    let installed = true;
    for (const { name, pack } of packs) {
      const key = this.key(name, pack);
      installed &&= await caches.has(key) && Boolean(await (await caches.open(key)).match(this.marker));
      bytes += (await this.missing(name, pack)).reduce((sum, asset) => sum + asset.bytes, 0);
    }
    return { installed, bytes };
  }

  async install(id: string, progress: (fraction: number) => void): Promise<void> {
    const ready = await navigator.serviceWorker.getRegistration(this.base);
    if (!ready?.active) throw new Error('Offline shell is still installing');
    const packs = await Promise.all((await this.getPacks(id)).map(async entry => ({
      ...entry, assets: await this.missing(entry.name, entry.pack),
    })));
    const total = packs.reduce((sum, pack) => sum + pack.assets.reduce((n, asset) => n + asset.bytes, 0), 0);
    let done = 0;
    for (const { name, pack, assets } of packs) {
      const key = this.key(name, pack);
      const cache = await caches.open(key);
      for (let i = 0; i < assets.length; i += 5) {
        await Promise.all(assets.slice(i, i + 5).map(async asset => {
          const url = new URL(asset.path, this.base).href;
          const response = await fetch(url, { cache: 'reload' });
          if (!response.ok) throw new Error(`Offline asset failed: ${asset.path}`);
          await cache.put(url, response);
          done += asset.bytes;
          progress(done / Math.max(1, total));
        }));
      }
      await cache.put(this.marker, new Response('complete'));
      const old = (await caches.keys()).filter(entry => entry.startsWith(`${prefix}${name}:`) && entry !== key);
      await Promise.all(old.map(entry => caches.delete(entry)));
    }
    progress(1);
  }
}
