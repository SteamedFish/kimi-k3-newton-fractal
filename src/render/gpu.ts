import { splitHiLo, type ViewState } from '../view';
import { splitF64 } from './ds';
import { buildShader, buildShaderDS } from './shader';
import { getPalette, PALETTES } from './palettes';

export interface FrameParams {
  /** View in CSS-pixel units; the renderer converts to device pixels internally. */
  view: ViewState;
  maxIter: number;
  /** Slider constant values ordered by ParseResult.constants (max 16). */
  consts: readonly number[];
  /** Flat [re, im, paletteT, 0] × ≤8 roots (one root per vec4). */
  roots: readonly number[];
  /** Render with the double-single deep-zoom pipeline when available. */
  deep?: boolean;
}

const UNIFORM_SIZE = 224;
const UNIFORM_FLOATS = UNIFORM_SIZE / 4;
const DS_UNIFORM_SIZE = 336;
const DS_UNIFORM_FLOATS = DS_UNIFORM_SIZE / 4;
// TDR guard: a DS iteration costs ~10-20x an f32 one (transcendentals much
// more); 1024 uncapped DS iterations on non-converging pixels can exceed the
// OS GPU watchdog and kill the device, so the DS pipeline caps maxIter lower.
const DS_MAX_ITER = 256;
// Adaptive DS iteration budget: measured GPU frame time (onSubmittedWorkDone)
// drives the cap between these bounds so near-Julia views stay interactive
// even on weak GPUs (non-converged pixels go black instead of freezing).
const DS_ITER_MIN = 32;
const DS_FRAME_SLOW_MS = 250;
const DS_FRAME_FAST_MS = 90;
const MAX_ROOTS = 8;
const MAX_CONSTS = 16;

/**
 * WebGPU renderer. `create` returns null when WebGPU is unavailable so the caller
 * can show a friendly fallback. All methods are no-throw after creation; pipeline
 * (re)compilation happens in setExpression.
 */
export class NewtonRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly device: GPUDevice;
  private readonly context: GPUCanvasContext;
  private readonly format: GPUTextureFormat;
  private readonly uniformBuffer: GPUBuffer;
  private readonly dsUniformBuffer: GPUBuffer;
  private readonly pipelineLayout: GPUPipelineLayout;
  private readonly sampler: GPUSampler;
  private readonly bindGroups = new Map<string, GPUBindGroup>();
  private readonly dsBindGroups = new Map<string, GPUBindGroup>();
  private readonly paletteTextures: GPUTexture[] = [];
  private readonly uniformData = new Float32Array(UNIFORM_FLOATS);
  private readonly dsUniformData = new Float32Array(DS_UNIFORM_FLOATS);
  private activeBindGroup: GPUBindGroup | null = null;
  private activeDSBindGroup: GPUBindGroup | null = null;
  private pipeline: GPURenderPipeline | null = null;
  private pipelineDS: GPURenderPipeline | null = null;
  private exprGen = 0;
  private disposed = false;
  private dsIterCap = DS_MAX_ITER;
  private dsFrameEma = 0;
  private dsSubmitCount = 0;

  /** Human-readable WebGPU adapter description (e.g. "ANGLE (...)", "SwiftShader"). */
  adapterInfo = 'unknown';
  /** True when the adapter is CPU-rasterized (SwiftShader/llvmpipe): DS stays off. */
  isSoftwareAdapter = false;

  /** Current adaptive DS iteration budget (DS_MAX_ITER down to DS_ITER_MIN). */
  get dsIterBudget(): number {
    return this.dsIterCap;
  }

  static async create(canvas: HTMLCanvasElement): Promise<NewtonRenderer | null> {
    try {
      const gpu = typeof navigator !== 'undefined' ? navigator.gpu : undefined;
      if (!gpu) return null;
      const adapter = await gpu.requestAdapter();
      if (!adapter) return null;
      const device = await adapter.requestDevice();
      const context = canvas.getContext('webgpu');
      if (!context) {
        device.destroy();
        return null;
      }
      const format = gpu.getPreferredCanvasFormat();
      try {
        context.configure({ device, format, alphaMode: 'opaque' });
      } catch {
        device.destroy();
        return null;
      }
      const renderer = new NewtonRenderer(canvas, device, context, format);
      interface GPUAdapterInfoLike {
        vendor?: string;
        architecture?: string;
        device?: string;
        description?: string;
      }
      const info = (adapter as GPUAdapter & { info?: GPUAdapterInfoLike }).info;
      renderer.adapterInfo = info
        ? [info.vendor, info.architecture, info.device, info.description]
            .filter((s): s is string => typeof s === 'string' && s.length > 0)
            .join(' | ')
        : 'unknown';
      renderer.isSoftwareAdapter = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(
        renderer.adapterInfo,
      );
      renderer.watchDeviceLost();
      return renderer;
    } catch {
      return null;
    }
  }

  private constructor(
    canvas: HTMLCanvasElement,
    device: GPUDevice,
    context: GPUCanvasContext,
    format: GPUTextureFormat,
  ) {
    this.canvas = canvas;
    this.device = device;
    this.context = context;
    this.format = format;

    const bindGroupLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform' },
        },
        {
          binding: 1,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: 'float', viewDimension: '2d' },
        },
        {
          binding: 2,
          visibility: GPUShaderStage.FRAGMENT,
          sampler: { type: 'filtering' },
        },
      ],
    });
    this.pipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: [bindGroupLayout],
    });
    this.uniformBuffer = device.createBuffer({
      size: UNIFORM_SIZE,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.dsUniformBuffer = device.createBuffer({
      size: DS_UNIFORM_SIZE,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.sampler = device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });
    for (const p of PALETTES) {
      const tex = device.createTexture({
        size: { width: 256, height: 1 },
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      device.queue.writeTexture(
        { texture: tex },
        p.rgba,
        { bytesPerRow: 256 * 4, rowsPerImage: 1 },
        { width: 256, height: 1 },
      );
      this.paletteTextures.push(tex);
      this.bindGroups.set(
        p.id,
        device.createBindGroup({
          layout: bindGroupLayout,
          entries: [
            { binding: 0, resource: { buffer: this.uniformBuffer } },
            { binding: 1, resource: tex.createView() },
            { binding: 2, resource: this.sampler },
          ],
        }),
      );
      this.dsBindGroups.set(
        p.id,
        device.createBindGroup({
          layout: bindGroupLayout,
          entries: [
            { binding: 0, resource: { buffer: this.dsUniformBuffer } },
            { binding: 1, resource: tex.createView() },
            { binding: 2, resource: this.sampler },
          ],
        }),
      );
    }
    this.activeBindGroup =
      PALETTES.length > 0
        ? (this.bindGroups.get(getPalette('').id) ?? null)
        : null;
    this.activeDSBindGroup =
      PALETTES.length > 0
        ? (this.dsBindGroups.get(getPalette('').id) ?? null)
        : null;
  }

  private watchDeviceLost(): void {
    this.device.lost
      .then((info) => {
        this.pipeline = null;
        if (!this.disposed) {
          this.canvas.dispatchEvent(
            new CustomEvent('webgpu-device-lost', {
              detail: { reason: info.reason, message: info.message },
            }),
          );
        }
      })
      .catch(() => {
        // device.lost never rejects per spec; guard only to stay no-throw.
      });
  }

  /** Rebuild the render pipeline for a new expression pair (WGSL snippets from parser.emitWGSL). */
  async setExpression(fWgsl: string, dfWgsl: string): Promise<void> {
    const gen = ++this.exprGen;
    try {
      const module = this.device.createShaderModule({
        code: buildShader(fWgsl, dfWgsl),
      });
      const info = await module.getCompilationInfo();
      const errors = info.messages.filter((m) => m.type === 'error');
      if (errors.length > 0) {
        console.error(
          'WGSL shader compilation failed:\n' +
            errors
              .map((m) => `  ${m.lineNum}:${m.linePos} ${m.message}`)
              .join('\n'),
        );
        return;
      }
      const pipeline = await this.device.createRenderPipelineAsync({
        layout: this.pipelineLayout,
        vertex: { module, entryPoint: 'vsMain' },
        fragment: {
          module,
          entryPoint: 'fsMain',
          targets: [{ format: this.format }],
        },
        primitive: { topology: 'triangle-list' },
      });
      if (gen !== this.exprGen || this.disposed) return;
      this.pipeline = pipeline;
    } catch (err) {
      console.error('Failed to build WebGPU render pipeline:', err);
    }
  }

  /**
   * Rebuild the double-single deep-zoom pipeline (parser.emitWGSLDS snippets).
   * Returns false when compilation fails — the caller keeps the f32 floor.
   */
  async setExpressionDS(fWgslDS: string, dfWgslDS: string): Promise<boolean> {
    const gen = ++this.exprGen;
    try {
      const module = this.device.createShaderModule({
        code: buildShaderDS(fWgslDS, dfWgslDS),
      });
      const info = await module.getCompilationInfo();
      const errors = info.messages.filter((m) => m.type === 'error');
      if (errors.length > 0) {
        console.error(
          'WGSL DS shader compilation failed:\n' +
            errors
              .map((m) => `  ${m.lineNum}:${m.linePos} ${m.message}`)
              .join('\n'),
        );
        return false;
      }
      const pipeline = await this.device.createRenderPipelineAsync({
        layout: this.pipelineLayout,
        vertex: { module, entryPoint: 'vsMain' },
        fragment: {
          module,
          entryPoint: 'fsMain',
          targets: [{ format: this.format }],
        },
        primitive: { topology: 'triangle-list' },
      });
      if (gen !== this.exprGen || this.disposed) return false;
      this.pipelineDS = pipeline;
      return true;
    } catch (err) {
      console.error('Failed to build WebGPU DS render pipeline:', err);
      return false;
    }
  }

  /** Switch the active palette (id from src/render/palettes.ts PALETTES). */
  setPalette(id: string): void {
    const bindGroup = this.bindGroups.get(getPalette(id).id);
    if (bindGroup) this.activeBindGroup = bindGroup;
    const dsBindGroup = this.dsBindGroups.get(getPalette(id).id);
    if (dsBindGroup) this.activeDSBindGroup = dsBindGroup;
  }

  /** Sync backing size with clientWidth/Height * devicePixelRatio (capped at 2). Call on resize. */
  resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  render(p: FrameParams): void {
    if (this.disposed || !this.pipeline || !this.activeBindGroup) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const cw = this.canvas.clientWidth;
    if (w === 0 || h === 0 || cw === 0) return;
    const useDS = p.deep === true && this.pipelineDS !== null && this.activeDSBindGroup !== null;
    try {
      if (useDS) {
        this.renderDS(p, w, h, cw);
        return;
      }
      const d = this.uniformData;
      const scalePerDevicePx = p.view.scale * (cw / w);
      // Fold the (px - 0.5 * res) centering into the center in float64: the
      // uniform struct has no resolution field. See shader.ts fsMain.
      const [cxHi, cxLo] = splitHiLo(p.view.cx - 0.5 * w * scalePerDevicePx);
      const [cyHi, cyLo] = splitHiLo(p.view.cy + 0.5 * h * scalePerDevicePx);
      const numRoots = Math.min(MAX_ROOTS, p.roots.length >> 2);
      const numConsts = Math.min(MAX_CONSTS, p.consts.length);
      d.fill(0);
      d[0] = cxHi;
      d[1] = cxLo;
      d[2] = cyHi;
      d[3] = cyLo;
      d[4] = scalePerDevicePx;
      d[5] = p.maxIter;
      d[6] = numRoots;
      d[7] = numConsts;
      for (let i = 0; i < numConsts; i++) d[8 + i] = p.consts[i];
      for (let r = 0; r < numRoots; r++) {
        d[24 + 4 * r] = p.roots[4 * r];
        d[25 + 4 * r] = p.roots[4 * r + 1];
        d[26 + 4 * r] = p.roots[4 * r + 2];
      }
      this.device.queue.writeBuffer(this.uniformBuffer, 0, d);
      this.draw(this.pipeline as GPURenderPipeline, this.activeBindGroup as GPUBindGroup);
    } catch (err) {
      console.error('WebGPU render failed:', err);
    }
  }

  /**
   * Double-single frame: every transported value is split hi/lo so the shader
   * sees ~48-bit centers, scales, constants and root positions (plain f32
   * transport would re-inject the 1e-7 wall through the constants).
   * Layout (floats): center 0-3, params0 4-7 (scaleHi/Lo, maxIter, numRoots),
   * params1 8-11 (numConsts), consts 12-43 (DS reals, two per vec4),
   * roots 44-75 (reHi, reLo, imHi, imLo), rootT 76-83.
   */
  private renderDS(p: FrameParams, w: number, h: number, cw: number): void {
    const d = this.dsUniformData;
    const scalePerDevicePx = p.view.scale * (cw / w);
    const [cxHi, cxLo] = splitHiLo(p.view.cx - 0.5 * w * scalePerDevicePx);
    const [cyHi, cyLo] = splitHiLo(p.view.cy + 0.5 * h * scalePerDevicePx);
    const [sHi, sLo] = splitF64(scalePerDevicePx);
    const numRoots = Math.min(MAX_ROOTS, p.roots.length >> 2);
    const numConsts = Math.min(MAX_CONSTS, p.consts.length);
    d.fill(0);
    d[0] = cxHi;
    d[1] = cxLo;
    d[2] = cyHi;
    d[3] = cyLo;
    d[4] = sHi;
    d[5] = sLo;
    d[6] = Math.min(p.maxIter, this.dsIterCap);
    d[7] = numRoots;
    d[8] = numConsts;
    for (let i = 0; i < numConsts; i++) {
      const [hi, lo] = splitF64(p.consts[i]);
      d[12 + 2 * i] = hi;
      d[12 + 2 * i + 1] = lo;
    }
    for (let r = 0; r < numRoots; r++) {
      const [reHi, reLo] = splitF64(p.roots[4 * r]);
      const [imHi, imLo] = splitF64(p.roots[4 * r + 1]);
      d[44 + 4 * r] = reHi;
      d[44 + 4 * r + 1] = reLo;
      d[44 + 4 * r + 2] = imHi;
      d[44 + 4 * r + 3] = imLo;
      d[76 + r] = p.roots[4 * r + 2];
    }
    this.device.queue.writeBuffer(this.dsUniformBuffer, 0, d);
    this.draw(this.pipelineDS as GPURenderPipeline, this.activeDSBindGroup as GPUBindGroup, true);
  }

  private noteDSFrame(ms: number): void {
    this.dsFrameEma = this.dsFrameEma === 0 ? ms : this.dsFrameEma * 0.6 + ms * 0.4;
    if (this.dsFrameEma > DS_FRAME_SLOW_MS && this.dsIterCap > DS_ITER_MIN) {
      this.dsIterCap = Math.max(DS_ITER_MIN, this.dsIterCap >> 1);
      this.dsFrameEma = 0;
    } else if (this.dsFrameEma < DS_FRAME_FAST_MS && this.dsIterCap < DS_MAX_ITER) {
      this.dsIterCap = Math.min(DS_MAX_ITER, this.dsIterCap + 32);
      this.dsFrameEma = 0;
    }
  }

  private draw(pipeline: GPURenderPipeline, bindGroup: GPUBindGroup, timed = false): void {
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.context.getCurrentTexture().createView(),
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
        },
      ],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.draw(3);
    pass.end();
    this.device.queue.submit([encoder.finish()]);
    if (timed) {
      const id = ++this.dsSubmitCount;
      const t0 = performance.now();
      const queue = this.device.queue as GPUQueue & {
        onSubmittedWorkDone?: () => Promise<void>;
      };
      queue.onSubmittedWorkDone?.()
        .then(() => {
          if (id === this.dsSubmitCount && !this.disposed) {
            this.noteDSFrame(performance.now() - t0);
          }
        })
        .catch(() => {
          // device lost mid-frame: the lost-handler reports it; nothing to adapt
        });
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.pipeline = null;
    this.activeBindGroup = null;
    this.bindGroups.clear();
    try {
      this.uniformBuffer.destroy();
    } catch (err) {
      console.warn('uniform buffer destroy failed:', err);
    }
    try {
      this.dsUniformBuffer.destroy();
    } catch (err) {
      console.warn('DS uniform buffer destroy failed:', err);
    }
    for (const tex of this.paletteTextures) {
      try {
        tex.destroy();
      } catch (err) {
        console.warn('palette texture destroy failed:', err);
      }
    }
    try {
      this.context.unconfigure();
    } catch (err) {
      console.warn('context unconfigure failed:', err);
    }
    this.device.destroy();
  }
}
