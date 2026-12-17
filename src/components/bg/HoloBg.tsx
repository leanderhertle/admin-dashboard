import { useEffect, useRef } from 'react'

/*
 * Hintergrund „Holo“: holografisches Halftone-Punktraster (WebGL), übernommen aus dev\dashboard.html (class HoloBg).
 * Neu: Farbbereich per hue0/hueSpan einstellbar – hue0=0, hueSpan=1 = bunt wie bisher,
 * hue0≈0.01, hueSpan≈0.12 = warm (Rot → Orange → Gelb) passend zum Look „Glut“.
 * Läuft mit requestAnimationFrame (pausiert von selbst, wenn das Fenster minimiert ist).
 */
// sharp < 1 = schmalere, deutlichere Wellenfront; rim < 1 = weniger Dauerleuchten an den Bildrändern
export type HoloOpts = {
  dotSize?: number; feather?: number; speed?: number; gain?: number; hue0?: number; hueSpan?: number; sat?: number
  sharp?: number; rim?: number
}

const VS = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'
const FS = `precision highp float;
uniform vec2 uRes;uniform float uTime,uDpr,uDot,uFeather,uAng,uGain,uHue0,uHueSpan,uSat,uSharp,uRim;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
vec3 hsv2rgb(vec3 c){vec3 p=abs(fract(c.xxx+vec3(0.,2./3.,1./3.))*6.-3.);return c.z*mix(vec3(1.),clamp(p-1.,0.,1.),c.y);}
float sdBox(vec2 p,vec2 b){vec2 q=abs(p)-b;return length(max(q,0.))+min(max(q.x,q.y),0.);}
vec2 lightAt(vec2 uv,float t){
 vec2 ctr=vec2(.5*uRes.x/uRes.y,.5);float w=6.2831853/11.;
 float ang=uAng+t*.026+.30*sin(t*.045);/* dreht sich langsam rundherum (~4 min bei voller Geschwindigkeit) */vec2 dir=vec2(cos(ang),sin(ang)),per=vec2(-dir.y,dir.x),q=uv-ctr;
 float along=dot(q,dir),side=dot(q,per),reach=abs(dir.x)*ctr.x+abs(dir.y)*ctr.y;
 float ph=t*w+.8*sin(t*.13)+.5*sin(t*.071+1.3),amp=.84+.10*sin(t*.093+.4),pos=reach*amp*sin(ph),vel=cos(ph);
 float bend=.07*sin(side*5.+t*.9)+.03*sin(side*9.-t*.6)+.05*(noise(vec2(side*2.5,t*.15))-.5);
 float x=along+bend-pos,wF=(.085-.055*vel)*uSharp,wB=(.085+.055*vel)*uSharp;
 float crest=x>0.?exp(-x*x/wF):exp(-x*x/wB);
 float hF=.135-.065*vel,hB=.135+.065*vel,halo=x>0.?exp(-x*x/hF):exp(-x*x/hB);
 crest*=(.75+.25*noise(vec2(side*4.+t*.5,1.7)))*(1.+.45*(1.-abs(vel)));
 return vec2(clamp(crest*1.1,0.,1.3),halo);}
void main(){
 vec2 px=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y);float t=uTime,aa=uDpr,fe=uFeather;
 float sd=sdBox(px-uRes*.5,uRes*.5-fe*.6),mask=1.-smoothstep(-fe,fe*.4,sd);
 if(mask<=.001){gl_FragColor=vec4(0.);return;}
 float sp=uDot,rowH=sp*.866,r=floor(px.y/rowH),off=mod(r,2.)*.5,c=floor(px.x/sp-off);
 vec2 cell=vec2(c,r),ctr=vec2((c+off+.5)*sp,(r+.5)*rowH);float dist=length(px-ctr);
 vec2 uvC=ctr/uRes,uvA=vec2(uvC.x*uRes.x/uRes.y,uvC.y),LH=lightAt(uvA,t);float H=LH.y;
 float eIn=max(-sdBox(ctr-uRes*.5,uRes*.5-fe*.6),0.)/uRes.y,rim=exp(-eIn/.055);
 float L=clamp((LH.x*(1.+1.2*uRim*exp(-eIn/.08))+rim*.85*uRim)*uGain,0.,1.4);H*=uGain;
 float rad=sp*mix(.16,.42,smoothstep(0.,1.,L)),dotM=1.-smoothstep(rad-aa,rad+aa*.5,dist);
 float ringW=min(max(aa*.9,rad*.35),rad*.5),core=1.-smoothstep(rad-ringW-aa*.5,rad-ringW+aa*.5,dist);
 float hue=uHue0+uHueSpan*fract(dot(uvA,vec2(.55,.85))+hash(cell)*.35+t*.04),bri=.10+.85*L;
 vec3 col=mix(vec3(.072)+vec3(.10)*L,hsv2rgb(vec3(hue,uSat,1.))*bri,dotM*.9);
 col=mix(col,vec3(bri),core*.95)+vec3(.04)*L;
 float rH=max(sp*.15,.8*aa),hDot=1.-smoothstep(rH-aa*.6,rH+aa*.6,dist);
 col=mix(col,vec3(.75),hDot*H*(1.-smoothstep(.12,.45,L))*.85);
 gl_FragColor=vec4(col*mask,mask);}`

export function HoloBg(props: HoloOpts) {
  const ref = useRef<HTMLDivElement>(null)
  const optsRef = useRef(props)
  optsRef.current = props

  useEffect(() => {
    // Canvas je Lauf neu anlegen (beim Aufräumen wird der WebGL-Kontext freigegeben)
    const cv = document.createElement('canvas')
    cv.className = 'block h-full w-full'
    ref.current!.appendChild(cv)
    const gl = cv.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false, powerPreference: 'low-power' })
    if (!gl) {
      cv.remove()
      return
    }
    const t0 = performance.now() - Math.random() * 9e5 // eigener Startpunkt -> eigene Welle
    const ang = Math.random() * 6.2832
    let w = 0
    let h = 0
    let dpr = 1
    let raf = 0
    let u: Record<string, WebGLUniformLocation | null> = {}

    const init = () => {
      const sh = (ty: number, src: string) => {
        const s = gl.createShader(ty)!
        gl.shaderSource(s, src)
        gl.compileShader(s)
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'Shader')
        return s
      }
      const p = gl.createProgram()!
      gl.attachShader(p, sh(gl.VERTEX_SHADER, VS))
      gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS))
      gl.linkProgram(p)
      gl.useProgram(p)
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
      const l = gl.getAttribLocation(p, 'p')
      gl.enableVertexAttribArray(l)
      gl.vertexAttribPointer(l, 2, gl.FLOAT, false, 0, 0)
      u = {}
      for (const n of ['uRes', 'uTime', 'uDpr', 'uDot', 'uFeather', 'uAng', 'uGain', 'uHue0', 'uHueSpan', 'uSat', 'uSharp', 'uRim'])
        u[n] = gl.getUniformLocation(p, n)
      gl.uniform1f(u.uAng, ang)
    }

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop)
      if (!w || !h) return
      const o = { dotSize: 7, feather: 8, speed: 1, gain: 1, hue0: 0, hueSpan: 1, sat: 0.75, sharp: 1, rim: 1, ...optsRef.current }
      gl.viewport(0, 0, w, h)
      gl.uniform2f(u.uRes, w, h)
      gl.uniform1f(u.uTime, ((now - t0) / 1000) * o.speed)
      gl.uniform1f(u.uDpr, dpr)
      gl.uniform1f(u.uDot, o.dotSize * dpr)
      gl.uniform1f(u.uFeather, o.feather * dpr)
      gl.uniform1f(u.uGain, o.gain)
      gl.uniform1f(u.uHue0, o.hue0)
      gl.uniform1f(u.uHueSpan, o.hueSpan)
      gl.uniform1f(u.uSat, o.sat)
      gl.uniform1f(u.uSharp, o.sharp)
      gl.uniform1f(u.uRim, o.rim)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    }

    // Größe nur über den ResizeObserver (kein Layout im Bild-Takt)
    const ro = new ResizeObserver((es) => {
      const r = es[0].contentRect
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      w = Math.round(r.width * dpr)
      h = Math.round(r.height * dpr)
      if (w && h) {
        cv.width = w
        cv.height = h
      }
    })
    ro.observe(cv)
    const lost = (e: Event) => {
      e.preventDefault()
      cancelAnimationFrame(raf)
      raf = 0
    }
    const back = () => {
      init()
      raf = requestAnimationFrame(loop)
    }
    cv.addEventListener('webglcontextlost', lost)
    cv.addEventListener('webglcontextrestored', back)
    init()
    raf = requestAnimationFrame(loop)

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      cv.removeEventListener('webglcontextlost', lost)
      cv.removeEventListener('webglcontextrestored', back)
      gl.getExtension('WEBGL_lose_context')?.loseContext()
      cv.remove()
    }
  }, [])

  return <div ref={ref} className="pointer-events-none absolute inset-0" />
}
