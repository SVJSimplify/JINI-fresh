/**
 * Looks about in a photo that was taken all around. From God's Eye View by Bilawal Sidhu
 * (src/layers/streetLevel/panorama.js, commit 77cdafc; MIT, Copyright (c) 2026 Bilawal Sidhu), in TypeScript and shorter.
 * One triangle covers the canvas, and each point of it asks which part of the photo lies in its direction.
 */
const VERTEX = "attribute vec2 a; varying vec2 v; void main(){ v = a; gl_Position = vec4(a, 0., 1.); }";
const FRAGMENT = `precision highp float; uniform sampler2D uImage; uniform vec4 uView; varying vec2 v; const float PI = 3.141592653589793;
void main(){ vec3 r = normalize(vec3(v.x * uView.z * uView.w, v.y * uView.z, -1.));
  float cp = cos(uView.y), sp = sin(uView.y); r = vec3(r.x, r.y * cp - r.z * sp, r.y * sp + r.z * cp);
  float cy = cos(uView.x), sy = sin(uView.x); r = vec3(r.x * cy - r.z * sy, r.y, r.x * sy + r.z * cy);
  gl_FragColor = texture2D(uImage, vec2(.5 + atan(r.x, -r.z) / (2. * PI), .5 - asin(clamp(r.y, -1., 1.)) / PI)); }`;
const RAD = Math.PI / 180;

export class Panorama {
  private readonly gl: WebGLRenderingContext;
  private readonly view: WebGLUniformLocation | null;
  private readonly ro: ResizeObserver;
  private frame = 0;
  private way?: number;
  /** Degrees from the middle of the photo to the right, up, and how wide one looks. */
  yaw = 0;
  pitch = 0;
  fov = 78;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl", { antialias: false, depth: false });
    if (!gl) throw new Error("no 3D");
    this.gl = gl;
    const program = gl.createProgram()!;
    for (const [kind, code] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const s = gl.createShader(kind)!;
      gl.shaderSource(s, code);
      gl.compileShader(s);
      gl.attachShader(program, s);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("no 3D");
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(program, "a");
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    this.view = gl.getUniformLocation(program, "uView");
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(canvas);
  }
  /** `way`: where its middle looks, so that one goes on looking the same way when driving on. */
  show(image: TexImageSource, way?: number): void {
    const { gl } = this;
    if (way !== undefined && this.way !== undefined) this.yaw += this.way - way;
    this.way = way;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, x);
    this.draw();
  }
  turn(dx: number, dy: number): void {
    const k = this.fov / Math.max(1, this.canvas.clientHeight);
    this.yaw -= dx * k;
    this.pitch = Math.max(-85, Math.min(85, this.pitch + dy * k));
    this.draw();
  }
  zoom(k: number): void {
    this.fov = Math.max(30, Math.min(100, this.fov * k));
    this.draw();
  }
  private draw(): void {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      const { gl, canvas: c } = this;
      const px = Math.min(2, window.devicePixelRatio || 1);
      const [w, h] = [Math.max(1, Math.round(c.clientWidth * px)), Math.max(1, Math.round(c.clientHeight * px))];
      if (c.width !== w || c.height !== h) [c.width, c.height] = [w, h];
      gl.viewport(0, 0, w, h);
      gl.uniform4f(this.view, this.yaw * RAD, this.pitch * RAD, Math.tan((this.fov / 2) * RAD), w / h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    });
  }
  close(): void {
    cancelAnimationFrame(this.frame);
    this.ro.disconnect();
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
