import type { PerformanceTelemetry, QualityTier } from '../types/waves';

export type ActiveQualityTier = Exclude<QualityTier, 'auto'>;

export interface QualityRenderConfig {
  tier: ActiveQualityTier;
  /** Ocean surface grid segments along X (shoreline) and Z (cross-shore). */
  meshSegX: number;
  meshSegZ: number;
  /** Bathymetry seabed grid segments along X and Z. */
  seabedSegX: number;
  seabedSegZ: number;
  /** Maximum devicePixelRatio cap for the WebGL canvas. */
  dprCap: number;
  /** Active JONSWAP/Gerstner spectral wave components evaluated per vertex (6..12). */
  waveCount: number;
  /** Fragment shader animated capillary normal FBM octaves (2..4). */
  fbmOctaves: number;
  /** Underwater seabed caustics enablement. */
  causticsEnabled: boolean;
  /** Ballistic GPU sea spray & rock-impact splash particle budget. */
  particleCount: number;
  /** Cutaway cross-section subdivision count. */
  cutawaySegments: number;
}

const TIER_ORDER: ActiveQualityTier[] = ['eco', 'balanced', 'high', 'ultra'];

const DESKTOP_TIER_CONFIGS: Record<ActiveQualityTier, QualityRenderConfig> = {
  ultra: {
    tier: 'ultra',
    meshSegX: 192,
    meshSegZ: 144,
    seabedSegX: 120,
    seabedSegZ: 96,
    dprCap: 2.0,
    waveCount: 12,
    fbmOctaves: 4,
    causticsEnabled: true,
    particleCount: 600,
    cutawaySegments: 120,
  },
  high: {
    tier: 'high',
    meshSegX: 152,
    meshSegZ: 112,
    seabedSegX: 96,
    seabedSegZ: 76,
    dprCap: 1.75,
    waveCount: 10,
    fbmOctaves: 3,
    causticsEnabled: true,
    particleCount: 380,
    cutawaySegments: 96,
  },
  balanced: {
    tier: 'balanced',
    meshSegX: 112,
    meshSegZ: 88,
    seabedSegX: 72,
    seabedSegZ: 60,
    dprCap: 1.35,
    waveCount: 8,
    fbmOctaves: 2,
    causticsEnabled: true,
    particleCount: 220,
    cutawaySegments: 76,
  },
  eco: {
    tier: 'eco',
    meshSegX: 80,
    meshSegZ: 64,
    seabedSegX: 52,
    seabedSegZ: 44,
    dprCap: 1.0,
    waveCount: 6,
    fbmOctaves: 2,
    causticsEnabled: false,
    particleCount: 90,
    cutawaySegments: 56,
  },
};

const MOBILE_TIER_CONFIGS: Record<ActiveQualityTier, QualityRenderConfig> = {
  ultra: {
    tier: 'ultra',
    meshSegX: 144,
    meshSegZ: 112,
    seabedSegX: 88,
    seabedSegZ: 72,
    dprCap: 1.75,
    waveCount: 10,
    fbmOctaves: 3,
    causticsEnabled: true,
    particleCount: 320,
    cutawaySegments: 90,
  },
  high: {
    tier: 'high',
    meshSegX: 116,
    meshSegZ: 90,
    seabedSegX: 72,
    seabedSegZ: 60,
    dprCap: 1.5,
    waveCount: 9,
    fbmOctaves: 3,
    causticsEnabled: true,
    particleCount: 220,
    cutawaySegments: 76,
  },
  balanced: {
    tier: 'balanced',
    meshSegX: 88,
    meshSegZ: 70,
    seabedSegX: 56,
    seabedSegZ: 48,
    dprCap: 1.25,
    waveCount: 7,
    fbmOctaves: 2,
    causticsEnabled: true,
    particleCount: 130,
    cutawaySegments: 64,
  },
  eco: {
    tier: 'eco',
    meshSegX: 64,
    meshSegZ: 52,
    seabedSegX: 44,
    seabedSegZ: 36,
    dprCap: 1.0,
    waveCount: 6,
    fbmOctaves: 2,
    causticsEnabled: false,
    particleCount: 60,
    cutawaySegments: 48,
  },
};

export interface DeviceProfile {
  isMobile: boolean;
  isSoftwareRenderer: boolean;
  hardwareConcurrency: number;
  deviceMemoryGb: number;
  nativeDpr: number;
  recommendedInitialTier: ActiveQualityTier;
}

export function detectDeviceProfile(gl?: WebGLRenderingContext | WebGL2RenderingContext | null): DeviceProfile {
  const win = typeof window !== 'undefined' ? window : null;
  const nav = typeof navigator !== 'undefined' ? navigator : null;

  const ua = nav?.userAgent ?? '';
  const coarsePointer = win?.matchMedia ? win.matchMedia('(pointer: coarse)').matches : false;
  const narrowScreen = win ? win.innerWidth < 820 : false;
  const mobileUa = /Android|iPhone|iPad|iPod|Mobile|webOS/i.test(ua);
  const isMobile = mobileUa || (coarsePointer && narrowScreen);

  const hardwareConcurrency = nav?.hardwareConcurrency ?? 4;
  const deviceMemoryGb = (nav as Navigator & { deviceMemory?: number } | null)?.deviceMemory ?? (isMobile ? 4 : 8);
  const nativeDpr = win ? Math.min(win.devicePixelRatio || 1, 2.5) : 1;

  let isSoftwareRenderer = false;
  if (gl) {
    try {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const rendererStr = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? '') : String(gl.getParameter(gl.RENDERER) ?? '');
      if (/SwiftShader|llvmpipe|Software|Basic Render|ANGLE.*Microsoft Basic/i.test(rendererStr)) {
        isSoftwareRenderer = true;
      }
    } catch {
      // Ignore restricted GL extension queries
    }
  }

  let recommendedInitialTier: ActiveQualityTier = 'ultra';
  if (isSoftwareRenderer) {
    recommendedInitialTier = 'balanced';
  } else if (isMobile) {
    recommendedInitialTier = deviceMemoryGb <= 3 || hardwareConcurrency <= 4 ? 'balanced' : 'high';
  } else if (hardwareConcurrency <= 4 && deviceMemoryGb <= 4) {
    recommendedInitialTier = 'high';
  }

  return {
    isMobile,
    isSoftwareRenderer,
    hardwareConcurrency,
    deviceMemoryGb,
    nativeDpr,
    recommendedInitialTier,
  };
}

export function getTierConfig(tier: ActiveQualityTier, isMobile: boolean): QualityRenderConfig {
  return isMobile ? MOBILE_TIER_CONFIGS[tier] : DESKTOP_TIER_CONFIGS[tier];
}

function snapRefreshRate(medianDtMs: number): number {
  if (medianDtMs <= 7.6) return 144;
  if (medianDtMs <= 10.6) return 120;
  if (medianDtMs <= 13.0) return 90;
  return 60;
}

export interface GovernorUpdateResult {
  tierChanged: boolean;
  config: QualityRenderConfig;
  telemetry: PerformanceTelemetry | null;
}

/**
 * Closed-loop 120Hz/60Hz Adaptive Performance Governor.
 * - Measures real display refresh cadence over initial frames (supports 60Hz, 90Hz, 120Hz ProMotion, 144Hz).
 * - Maintains zero-GC exponential moving average of frame times.
 * - Automatically steps quality up/down with hysteresis in 'auto' mode so desktop hits 120fps and mobile stays smooth.
 */
export class AdaptivePerformanceGovernor {
  private readonly device: DeviceProfile;
  private requestedMode: QualityTier;
  private activeTier: ActiveQualityTier;

  private targetFps: number;
  private emaFrameMs: number;
  private refreshSamples: number[] = [];
  private refreshLocked = false;

  private evalElapsedMs = 0;
  private reportElapsedMs = 0;
  private consecutiveSlowWindows = 0;
  private consecutiveFastWindows = 0;
  private cooldownMs = 0;
  private viewportArea=0;
  private pixelBudget=0;
  private windowFrames=0;
  private windowElapsed=0;
  private fasterTicks=0;
  private comfortable=0;

  constructor(device: DeviceProfile, initialMode: QualityTier = 'auto') {
    this.device = device;
    this.requestedMode = initialMode;
    this.activeTier = initialMode === 'auto' ? device.recommendedInitialTier : initialMode;
    this.targetFps = device.isMobile ? 60 : 120;
    this.pixelBudget=device.isMobile?1400000:1450000;
    this.emaFrameMs = 1000 / this.targetFps;
  }

  public setMode(mode: QualityTier): { tierChanged: boolean; config: QualityRenderConfig } {
    const oldDpr=this.getEffectiveDpr();
    this.requestedMode = mode;
    const nextTier = mode === 'auto' ? this.device.recommendedInitialTier : mode;
    this.windowFrames = this.windowElapsed = this.comfortable = 0;
    const changed = nextTier !== this.activeTier;
    this.activeTier = nextTier;
    this.consecutiveSlowWindows = 0;
    this.consecutiveFastWindows = 0;
    this.cooldownMs = 1500;
    return { tierChanged: changed||oldDpr!==this.getEffectiveDpr(), config: this.getConfig() };
  }

  public getConfig(): QualityRenderConfig {
    return getTierConfig(this.activeTier, this.device.isMobile);
  }

  public setViewport(width:number,height:number){
    this.viewportArea=Math.max(width*height,1);
  }

  public getEffectiveDpr(): number {
    const manual=Math.min(this.device.nativeDpr, this.getConfig().dprCap);
    if(this.requestedMode!=='auto'||!this.viewportArea)return manual;
    const ratio=Math.sqrt(this.pixelBudget/this.viewportArea);
    // The HTML controls and map retain their native resolution.
    return Math.min(manual,Math.max(this.device.isMobile?1:.70,Math.round(ratio*40)/40));
  }


  public getTelemetrySnapshot(): PerformanceTelemetry {
    const cfg = this.getConfig();
    const rawFps = this.emaFrameMs > 0.5 ? 1000 / this.emaFrameMs : this.targetFps;
    return {
      fps: Math.round(Math.min(rawFps, this.targetFps + 4)),
      targetFps: this.targetFps,
      frameTimeMs: Number(this.emaFrameMs.toFixed(1)),
      activeTier: this.activeTier,
      dpr: Number(this.getEffectiveDpr().toFixed(2)),
      isMobile: this.device.isMobile,
      meshSegments: cfg.meshSegX * cfg.meshSegZ,
      particleCount: cfg.particleCount,
    };
  }

  /**
   * Feed raw frame delta (ms) each animation tick.
   * Returns `{ tierChanged, config, telemetry }` where `telemetry` is non-null ~2x/sec for UI pills.
   */
  public recordFrame(rawDtMs: number): GovernorUpdateResult {
    // Discard tab-background stalls or invalid spikes
    if (!Number.isFinite(rawDtMs) || rawDtMs < 1.5 || rawDtMs > 120) {
      return { tierChanged: false, config: this.getConfig(), telemetry: null };
    }

    // 1. Calibrate real display refresh rate over first ~45 valid frames
    if (!this.refreshLocked) {
      this.refreshSamples.push(rawDtMs);
      if (this.refreshSamples.length >= 42) {
        const sorted = [...this.refreshSamples].sort((a, b) => a - b);
        // Use 25th percentile to capture display vsync cadence even if GPU is moderately loaded
        const p25 = sorted[Math.floor(sorted.length * 0.25)];
        this.targetFps = snapRefreshRate(p25);
        this.refreshLocked = true;
        this.refreshSamples.length = 0;
      }
    }

    // Expensive first-time shader compilation can mask the real refresh
    // rate. Observe faster consecutive ticks after loading as well.
    if(this.refreshLocked&&this.targetFps<144){
      const higher=snapRefreshRate(rawDtMs);
      this.fasterTicks=higher>this.targetFps?this.fasterTicks+1:Math.max(0,this.fasterTicks-1);
      if(this.fasterTicks>27){
        this.fasterTicks=0;
        this.targetFps=this.targetFps<90?90:this.targetFps<120?120:144;
      }
    }

    // 2. Rolling EMA of frame time
    const alpha = 0.085;
    this.emaFrameMs = this.emaFrameMs + (rawDtMs - this.emaFrameMs) * alpha;

    // 3. Closed-loop adaptive tier regulation (only when mode === 'auto')
    let tierChanged = false;
    let resize=false;
    this.windowFrames++;
    this.windowElapsed+=rawDtMs;
    if(this.windowElapsed>=1100){
      const load=this.windowElapsed*this.targetFps/(1000*this.windowFrames);
      const previous=this.getEffectiveDpr();
      this.windowFrames=0;this.windowElapsed=0;
      if(this.requestedMode==='auto'&&this.refreshLocked&&this.viewportArea>0){
        // Reduce fragment workload before removing geometry. Device pixel
        // ratio alone is a poor proxy for a 4K monitor's cost.
        if(load>1.058){
          const current=this.viewportArea*previous*previous;
          this.pixelBudget=Math.max(540000,current*Math.max(.67,Math.min(.86,1/load)));
          this.comfortable=0;
        }else if(load<1.005&&++this.comfortable>=14){
          this.pixelBudget=Math.min(this.targetFps>=120?2750000:4700000,this.pixelBudget*1.10);
          this.comfortable=0;
        }else if(load>=1.005)this.comfortable=0;
        resize=this.getEffectiveDpr()!==previous;
      }
    }
    this.evalElapsedMs += rawDtMs;
    if (this.cooldownMs > 0) {
      this.cooldownMs = Math.max(0, this.cooldownMs - rawDtMs);
    }

    if (this.requestedMode === 'auto' && this.evalElapsedMs >= 1100 && this.cooldownMs <= 0) {
      this.evalElapsedMs = 0;
      const budgetMs = 1000 / this.targetFps;
      // Downgrade threshold: noticeably missing frame budget; on 120Hz allow gentle floor before stepping down
      const slowThreshold = budgetMs * (this.targetFps >= 120 ? 1.32 : 1.24);
      const fastThreshold = budgetMs * 0.84;
      const idx = TIER_ORDER.indexOf(this.activeTier);

      if (this.emaFrameMs > slowThreshold) {
        this.consecutiveSlowWindows += 1;
        this.consecutiveFastWindows = 0;
        if (this.consecutiveSlowWindows >= 2 && idx > 0) {
          this.activeTier = TIER_ORDER[idx - 1];
          this.consecutiveSlowWindows = 0;
          this.cooldownMs = 3200;
          tierChanged = true;
        }
      } else if (this.emaFrameMs < fastThreshold) {
        this.consecutiveFastWindows += 1;
        this.consecutiveSlowWindows = 0;
        if (this.consecutiveFastWindows >= 4 && idx < TIER_ORDER.length - 1) {
          this.activeTier = TIER_ORDER[idx + 1];
          this.consecutiveFastWindows = 0;
          this.cooldownMs = 4500;
          tierChanged = true;
        }
      } else {
        this.consecutiveSlowWindows = 0;
        this.consecutiveFastWindows = 0;
      }
    }

    // 4. Throttled telemetry emission (~2Hz = zero React overhead)
    this.reportElapsedMs += rawDtMs;
    let telemetry: PerformanceTelemetry | null = null;
    if (tierChanged || this.reportElapsedMs >= 500) {
      this.reportElapsedMs = 0;
      telemetry = this.getTelemetrySnapshot();
    }

    return { tierChanged:tierChanged||resize, config: this.getConfig(), telemetry };
  }
}
