import { ATMOS, CLOUDCOVER, DEPTH, HEIGHT, NOISE } from "./glsl";
import { Q } from "./quality";
import { REL } from "./taa";

/**
 * Ray-marched cumulus at half resolution, and the shafts of light in the haze.
 * rgb: light added, a: how much of the scene shows through. uSeed moves the dither: 0 keeps it fixed to the screen,
 * so a frame depends on nothing but its time; under TAA it changes each frame and the history averages it away.
 */
export const CLOUDS = `in vec2 uv; out vec4 o; uniform sampler2D uDepth, uDetail, uSunH; uniform sampler3D uVol; uniform vec3 uCam; uniform float uTime, uSeed;
${DEPTH}${ATMOS}${HEIGHT}${NOISE}${CLOUDCOVER}${REL}
const float Y0 = 1650., Y1 = 2500.;
const float SIGMA = .042; // extinction per metre of the densest cloud
const vec3 PUFF = vec3(-1560., 1930., -52.); // one small cloud sits right on the line
// 0..1. 'fine' adds the small turrets and wisps; the light march does without them
float dens(vec3 p, bool fine, float far){
  vec3 q = p + vec3(-6.,0.,3.)*uTime;
  float d = 0., a = 0.;
  if (p.y > Y0 && p.y < Y1) {
    // keep the flown face and the air in front of it mostly open
    float lane = smoothstep(700.,1900., abs(p.z-40.) + max(0.,p.x-600.)*.55);
    float cov = lane > 0. ? cloudCover(q.xz)*lane : 0.;
    if (cov > .23) { // below this even the fullest billow stays clear
      // a level but not ruled base; the fuller the sky, the higher the towers
      vec4 m = texture(uDetail, q.xz/1900.+.47);
      float base = 1700. + (m.b-.5)*110.;
      float top = base + 140. + 600.*cov*smoothstep(.30,.72,m.b);
      a = (p.y-base)/(top-base);
      if (a > 0. && a < 1.) {
        float shape = smoothstep(0.,.10,a)*(1.-smoothstep(.30,1.,a));
        float n = texture(uVol, q/1550.).r;
        d = n*.85 + cov*.72*(.35+.65*shape) - 1.06 - (1.-shape)*.22;
      }
    }
  }
  vec3 e = (p-PUFF)/vec3(96.,54.,108.);
  if (dot(e,e) < 1.) { // pulled out of round by the noise itself, so it reads as a torn scrap rather than a ball
    vec3 w = e + (vec3(texture(uVol,p/170.).r, texture(uVol,p/170.+.37).r, texture(uVol,p/170.+.71).r)-.5)*.85;
    float k = (1.-dot(w*vec3(1.,1.35,1.),w))*.42 - .46 + .5*texture(uVol, p/190.+.11).r; k *= 1.-smoothstep(.6,1.,dot(e,e));
    if (k > d) { d = k; a = .5+.5*e.y; } }
  if (d <= 0.) return 0.; // what follows only ever takes away, and its lookups were a sixth of the frame
  if (fine) {
    // cauliflower above, torn wisps along the base
    float x = texture(uVol, q/420.+.23).g;
    if (far < .9) x = mix(x*.68 + texture(uVol, q/130.+.61).g*.32, x*.9+.05, far); // the smallest turrets would only be grain from a distance
    d -= mix(x, 1.-x, smoothstep(.06,.24,a))*.30*(1.-clamp(d*2.6,0.,1.));
  }
  return clamp(d*5.5,0.,1.);
}
// morning mist on the valley floor: thickness per metre in the DEEP metres under FLOOR, and the metres in which it thins to a third
// above and below them: where the valley drops away the layer hangs in the air instead of filling the hole
const float MIST = .0005, FLOOR = 205., DEEP = 30., THIN = 62.;
// what a straight way of dt metres from height a to height b crosses of it. Not depthExp(): that one stops counting at forty of
// its scale heights, which is far off for the haze and two kilometres for this
float below(float y){ return y > 0. ? THIN*(1.-exp(-y/THIN)) : y > -DEEP ? y : -DEEP - THIN*(1.-exp((y+DEEP)/THIN)); }
float crossed(float a, float b, float dt){ a -= FLOOR; b -= FLOOR; return MIST*dt*(abs(b-a) < 1. ? exp(-max(0.,max(a,-DEEP-a))/THIN) : max(0., (below(b)-below(a))/(b-a))); }
float hg(float c, float g){ float g2 = g*g; return (1.-g2)/pow(1.+g2-2.*g*c,1.5); }
void main(){
  float z = viewZ(texture(uDepth,uv).r); vec3 R = rel(uv,z); float D = length(R); vec3 d = normalize(R);
  if (z > 60000.) D = 60000.;
  float jj = ign(gl_FragCoord.xy+uSeed*5.588); vec3 dark = vec3(0.), mist = vec3(0.); float c = dot(d,SUN), Tm = 1.;
  { float L = min(D, 6500.), a0 = 0.; float ph = scatter(d).y+.035; vec3 low = vec3(1.07,.95,.80)*12.*(ph*.8+.05), blue = vec3(.50,.60,.76); // the sun's part as in aerial(), so that mist and haze are of a piece
    for(int i=0;i<${Q.shafts};i++){ float a1 = L*pow(float(i+1)/${Q.shafts}.,1.7), t = mix(a0,a1,jj), dt = a1-a0, m = crossed(uCam.y+d.y*a0, uCam.y+d.y*a1, dt); a0 = a1; vec3 p = uCam+d*t;
      if (max(abs(p.x),abs(p.z)) > SZ*.5) break; float s = texture(uSunH, p.xz/SZ+.5).r; float shade = smoothstep(12.,-25.,p.y-s);
      dark += shade*BM*exp(-max(p.y,-200.)/HM)*dt*exp(-BM*1.1*depthExp(uCam.y,d.y,t,HM))*ph;
      // how much of it a step crosses is known exactly; only its light and its drifts are looked up along the way
      float gone = exp(-m*(.35+1.3*texture(uDetail, (p.xz+vec2(-5.,2.)*uTime)/1500.+.2).b));
      mist += Tm*(1.-gone)*(low*shade + blue); Tm *= gone; }
    dark *= vec3(1.07,.95,.80)*12.*.9; }
  float t0 = 0., t1 = min(D, 20000.);
  if (abs(d.y) > 1e-4) { float a = (Y0-uCam.y)/d.y, b = (Y1-uCam.y)/d.y; t0 = max(t0, min(a,b)); t1 = min(t1, max(a,b)); }
  else if (uCam.y < Y0 || uCam.y > Y1) t1 = 0.;
  if (t1 <= t0) { o = vec4(mist-dark,Tm); return; }
  float T = 1.; vec3 C = vec3(0.); float tm = 0., tw = 0.;
  // three orders of scattering, each dimmer, deeper reaching and less directed than the last
  vec3 ph = vec3(mix(hg(c,-.18), hg(c,.80), .28), .55*mix(hg(c,-.10), hg(c,.42), .4), .34);
  float j = ign(gl_FragCoord.xy+vec2(19.,7.)+uSeed*2.7), t = t0;
  bool was = false; // was the last step inside cloud
  float prev = 0.;
  for (int i=0;i<${Q.clouds};i++){
    if (t > t1 || T < .04) break;
    float dt = clamp(t*.028 + 14., 22., 420.)*(2.4-1.4*T)*${((52 / Q.clouds) ** 0.6).toFixed(3)}; // deeper in, less of each step is seen; fewer steps are longer, but too long would miss small clouds
    float at = t + j*dt;
    vec3 p = uCam + d*at; float k = at < t1 ? dens(p,true,smoothstep(600.,2800.,at)) : 0.;
    if (k <= 0.) { was = false; prev = t; t += dt*2.2; continue; }
    // entering: go back over the long step just taken, so the edge is not missed
    if (!was && t > t0 && t - prev > dt*1.2) { t = prev + dt; prev = t; was = true; continue; }
    was = true;
    // what lies deep inside, or far off, is lit with fewer samples
    float l = 0.; float ls = 34.; vec3 s = p; int n = T > .5 && at < 5000. ? 3 : 2; if (n == 2) ls = 60.;
    for(int m=0;m<n;m++){ s += SUN*ls; l += dens(s, m<1, 1.)*ls; ls *= 2.6; }
    float tau = l*SIGMA;
    float over = smoothstep(0.,230.,l); // buried towards the sun is mostly buried from the sky too
    float sun = exp(-tau)*ph.x + exp(-tau*.30)*ph.y*.45 + exp(-tau*.09)*ph.z*.13;
    // thin edges seen with the sun behind the camera are darker than the heart behind them
    float powder = mix(1., .45+.55*smoothstep(0.,.55,k), smoothstep(.5,-.4,c));
    float up = clamp((p.y-1700.)/450.,0.,1.);
    vec3 amb = mix(vec3(.36,.47,.66), vec3(.74,.86,1.08), up)*mix(1.,.55,over) + SUNLIGHT*.012*(1.-up); // the snowfields light the base a little
    vec3 S = SUNLIGHT*.235*sun*powder + amb*.74;
    float e = exp(-k*SIGMA*dt);
    C += T*(1.-e)*S; tm += T*(1.-e)*at; tw += T*(1.-e); T *= e;
    t += dt;
  }
  T = clamp((T-.04)/.96, 0., 1.);
  if (tw > 0.) { vec3 lit = aerial(C/max(1e-4,tw), uCam.y, d, tm/tw); C = lit*(1.-T); }
  // clouds hang above it: seen from over them it lies behind
  o = vec4((uCam.y > Y0 ? C + T*mist : mist + Tm*C) - dark*T, T*Tm);
}`;
