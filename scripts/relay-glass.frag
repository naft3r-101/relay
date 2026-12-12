#version 300 es
precision highp float;

// A pass per glass lens, from violet at the back to emerald at the front.
// Units are 500 px in icon.svg, with Y up and the camera looking along -Z.
uniform sampler2D behind;
uniform vec2 resolution;
uniform vec3 center, angles, nextCenter, nextAngles;
uniform float size, nextSize, time;
uniform int layer;
out vec4 pixel;

mat3 rotation(vec3 a) {
  vec3 s = sin(a), c = cos(a);
  return mat3(c.z,s.z,0, -s.z,c.z,0, 0,0,1)
       * mat3(c.y,0,-s.y, 0,1,0, s.y,0,c.y)
       * mat3(1,0,0, 0,c.x,s.x, 0,-s.x,c.x);
}

float square(float a) { return a*a; }
float bell(float a) { return exp(-a*a); }
float segment(vec2 p, vec2 a, vec2 b) {
  vec2 ab = b-a;
  return length(p-a-ab*clamp(dot(p-a,ab)/dot(ab,ab),0.,1.));
}
float side(vec2 p, vec2 a, vec2 b) {
  vec2 v=b-a;
  return dot(p-a,vec2(-v.y,v.x));
}
float outline(vec2 p, int id) {
  vec2 q = abs(p) - vec2(.379,.242);
  vec2 r = pow(max(q,0.),vec2(2.4));
  float d = min(max(q.x,q.y),0.)+pow(r.x+r.y,1./2.4)-.464;
  if (id != 2) return d;
  // Fillet the two joins where the speech tail meets the front face.
  vec2 a=vec2(-.59,-.50), b=vec2(-.65,-.79), c=vec2(-.28,-.59);
  float tail=min(segment(p,a,b), min(segment(p,b,c),segment(p,c,a)));
  if (min(side(p,a,b),min(side(p,b,c),side(p,c,a)))>0.) tail=-tail;
  tail-=.105;
  return min(d,tail)-.018*square(max(0.,1.-abs(d-tail)/.072));
}
float lens(vec3 p) {
  // Slightly crowned faces blend into semicircular polished edges.
  float edge=outline(p.xy,layer);
  float z=abs(p.z)-.16+.038*dot(p.xy,p.xy);
  float radius=.114-.028*smoothstep(.64,.80,-p.y);
  vec2 q=vec2(edge,z)+radius;
  return min(max(q.x,q.y),0.)+length(max(q,0.))-radius;
}
vec3 normalAt(vec3 p) {
  vec2 h=vec2(.0004,0.);
  return normalize(vec3(lens(p+h.xyy)-lens(p-h.xyy),lens(p+h.yxy)-lens(p-h.yxy),lens(p+h.yyx)-lens(p-h.yyx)));
}

void main() {
  vec2 uv=gl_FragCoord.xy/resolution;
  vec2 scale=2.56*resolution/resolution.y;
  vec2 xy=(uv-.5)*scale;
  vec4 bg=texture(behind,uv);
  pixel=bg;
  mat3 model=rotation(angles);
  vec3 local=transpose(model)*vec3((xy-center.xy)/size,0.);
  if (length(local)>1.24) return;
  vec3 view=transpose(model)*vec3(0,0,1);
  vec3 p=local+view*1.22;
  for (int i=0;i<60;++i) {
    float d=lens(p);
    if (d<.0001) break;
    p-=view*d;
    if (dot(p,view)<-1.22) return;
  }
  if (lens(p)>.0005) return;

  vec3 n=normalAt(p);
  vec3 N=model*n;
  vec3 entry=model*p*size+center;
  vec3 dir=refract(-view,n,1./1.49);
  vec3 exitPoint=p+dir*.002;
  for(int i=0;i<30;++i) {
    float stepSize=-lens(exitPoint);
    if (stepSize<.0001) break;
    exitPoint+=stepSize*dir;
  }
  float depth=length(p-exitPoint);
  vec3 rear=normalAt(exitPoint);
  vec3 ray=refract(dir,-rear,1.49);
  float trapped=1.-step(.5,dot(ray,ray));
  vec3 outDir=model*mix(ray,reflect(dir,rear),trapped);
  vec2 deflection=(model*(exitPoint-p)).xy*size+outDir.xy*.45;
  vec2 hit=uv+deflection/scale;
  float bevel=1.-clamp(n.z,0.,1.);
  // Frost and dispersion soften the edges seen through the glass.
  vec4 under=vec4(0.);
  for (int i=0;i<24;i++) {
    float f=float(i);
    vec2 delta=vec2(cos(f*2.4),sin(f*2.4))*sqrt(f)*.005;
    vec2 dispersion=.03*deflection/scale;
    vec2 sampleUV=hit+delta/scale;
    vec4 piece=texture(behind,sampleUV);
    piece.r=texture(behind,sampleUV+dispersion).r;
    piece.b=texture(behind,sampleUV-dispersion).b;
    under+=piece/24.;
  }

  vec3 tint=layer==0 ? vec3(.57,.19,1.) : layer==1 ? vec3(.045,.415,1.) : vec3(.012,.76,.515);
  vec3 glow=layer==0 ? vec3(1.,.57,1.) : layer==1 ? vec3(.12,.9,1.) : vec3(.25,1.,.77);
  float shade=clamp(.47-.32*p.x+.58*p.y,0.,1.);
  float caustic=bell((p.y+.62-.26*p.x+.26*p.x*p.x)/.25);
  vec3 body=tint*(.39+.74*shade)+glow*(.32*caustic+.11*shade);
  vec3 glass=mix(body,under.rgb*(.63+tint*.50)+body*.43,under.a*.66);
  float dist=-outline(p.xy,layer);
  vec3 edge=mix(tint*.32,glow,clamp(.62+.38*sin(19.*depth-2.6*p.x+2.*p.y)+.2*outDir.y,0.,1.));
  glass=mix(glass,edge,.86*smoothstep(0.,.58,bevel));
  float focus=clamp(.48-.42*p.x+.38*p.y,0.,1.);
  glass+=glow*(.5*bell((dist-.055)/.018)+.21*bell((dist-.093)/.009))*(.43+focus)
      *(1.-smoothstep(.7,.8,-p.y));
  glass*=1.-.67*bell((dist-.019)/.011);
  glass+=glow*.26*bell((dist-.148)/.083)*(.65-.65*sin(5.8*p.x+3.6*p.y+3.*angles.y));

  // Project the shadow of the next lens onto this one.
  if(layer!=2) {
    vec3 q=transpose(rotation(nextAngles))*(entry-nextCenter)/nextSize;
    float shadow=outline(q.xy+vec2(-.035,.055),layer+1);
    glass*=.53+.47*smoothstep(-.12,.13,shadow);
  }
  vec3 R=reflect(vec3(0,0,-1),N);
  float sweep=2.1*tanh((time-1.03)*3.45);
  float strip=R.x-.38*R.y+.42*xy.x-.16*xy.y-sweep;
  float key=dot(R,normalize(vec3(-.45,.78,.42)));
  float softbox=dot(R,normalize(vec3(.91,-.22,.36)));
  float shine=.28*bell(strip/.26)+.14*bell((strip-.04)/.065)
             +.85*smoothstep(.89,.98,key)+.82*smoothstep(.95,.992,softbox)
             +.68*bell((R.y-.76+.23*R.x)/.083)+.56*bell((R.y+.94+.18*R.x)/.048);
  float rim=pow(1.-max(0.,N.z),3.);
  shine+=rim*.88+.20*bell((dist-.004)/.004);
  float arc=p.y-.64*p.x+.32*p.x*p.x+.23*angles.y-.18*angles.x;
  shine+=.22*smoothstep(.62,.64,arc)*smoothstep(.26,.92,arc);
  shine+=.18*bell((arc-.94)/.23)+.11*bell((arc+.86)/.17);
  glass=mix(glass,vec3(1.),clamp(shine,0.,1.));

  if (layer==2) {
    // Rounded white chevron, raised slightly above the surface.
    vec2 c=p.xy+view.xy*.032;
    float mark=segment(vec2(c.x,abs(c.y)),vec2(-.179,.322),vec2(.191,0.))-.124;
    float shadow=segment(vec2(c.x-.012,abs(c.y+.026)),vec2(-.179,.322),vec2(.191,0.))-.124;
    glass*=1.-.42*exp(-max(0.,shadow)*25.);
    vec3 pearl=mix(vec3(.78,.91,.95),vec3(1.),.65+.31*c.y+.22*bell(strip/.34));
    pearl+=.14*bell((mark+.01)/.006);
    pearl-=.17*bell(mark/.008);
    glass=mix(glass,pearl,1.-smoothstep(-.001,.001,mark));
  }
  pixel=vec4(glass,mix(.84,1.,max(max(bg.a,shine),smoothstep(.1,.52,bevel))));
}
