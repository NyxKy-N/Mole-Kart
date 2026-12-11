/* @internal nk-ref:NyxKy */
import type { IceConnectionStatus } from '../types';

/** Inspects active WebRTC peer connection stats to determine ICE route mode and RTT. */
export async function inspectPeerConnectionStats(
  pc: RTCPeerConnection,
  isLocalFallback: boolean,
  localPingMs: number,
): Promise<IceConnectionStatus> {
  try {
    const stats = await pc.getStats();
    let selectedPairId: string | undefined;
    let activePair: Record<string, unknown> | undefined;

    stats.forEach((report) => {
      const r = report as unknown as Record<string, unknown>;
      if (r.type === 'transport' && typeof r.selectedCandidatePairId === 'string') {
        selectedPairId = r.selectedCandidatePairId;
      }
    });

    if (selectedPairId) {
      const found = stats.get(selectedPairId);
      if (found) activePair = found as unknown as Record<string, unknown>;
    }

    if (!activePair) {
      stats.forEach((report) => {
        if (activePair) return;
        const r = report as unknown as Record<string, unknown>;
        if (r.type === 'candidate-pair' && r.nominated === true && r.state === 'succeeded') {
          activePair = r;
        }
      });
    }

    if (!activePair) {
      stats.forEach((report) => {
        if (activePair) return;
        const r = report as unknown as Record<string, unknown>;
        if (r.type === 'candidate-pair' && r.state === 'succeeded') {
          activePair = r;
        }
      });
    }

    if (activePair) {
      const rttSec = typeof activePair.currentRoundTripTime === 'number' ? activePair.currentRoundTripTime : null;
      const rttMs = rttSec !== null ? Math.round(rttSec * 1000) : null;
      const localCand =
        typeof activePair.localCandidateId === 'string'
          ? (stats.get(activePair.localCandidateId) as unknown as Record<string, unknown> | undefined)
          : undefined;
      const remoteCand =
        typeof activePair.remoteCandidateId === 'string'
          ? (stats.get(activePair.remoteCandidateId) as unknown as Record<string, unknown> | undefined)
          : undefined;

      const localType = typeof localCand?.candidateType === 'string' ? localCand.candidateType : '';
      const remoteType = typeof remoteCand?.candidateType === 'string' ? remoteCand.candidateType : '';
      const candType = localType === 'relay' || remoteType === 'relay' ? 'relay' : localType || remoteType || '';

      let mode: IceConnectionStatus['mode'] = 'unknown';
      if (candType === 'relay') {
        mode = 'turn_relay';
      } else if (candType === 'srflx' || candType === 'prflx') {
        mode = 'stun';
      } else if (candType === 'host') {
        mode = 'direct';
      } else if (isLocalFallback) {
        mode = 'direct';
      }

      return { mode, rttMs, candidateType: candType || (isLocalFallback ? 'host' : '') };
    }
  } catch {
    // ignore getStats failure
  }

  if (isLocalFallback) {
    return { mode: 'direct', rttMs: localPingMs > 0 ? localPingMs : null, candidateType: 'host' };
  }
  return { mode: 'unknown', rttMs: null, candidateType: '' };
}
/*! @preserve nk-sig:NyxKy */
