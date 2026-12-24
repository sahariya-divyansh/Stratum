import { HEAT, rgb } from './palette.ts';

const vec3 = (h: string): string => `vec3(${rgb(h).map((v) => v.toFixed(4)).join(',')})`;

const COMMON = /* glsl */ `#version 300 es
precision highp float;
vec3 heat(float h) {
  h = clamp(h, 0.0, 1.0) * 4.0;
  vec3 c = mix(${vec3(HEAT[0])}, ${vec3(HEAT[1])}, clamp(h, 0.0, 1.0));
  c = mix(c, ${vec3(HEAT[2])}, clamp(h - 1.0, 0.0, 1.0));
  c = mix(c, ${vec3(HEAT[3])}, clamp(h - 2.0, 0.0, 1.0));
  return mix(c, ${vec3(HEAT[4])}, clamp(h - 3.0, 0.0, 1.0));
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
// How brightly each of the last three heartbeats lights a point at distance s from the gem.
float beatLight(float s, vec3 ages, float speed, float width) {
  vec3 d = (vec3(s) - ages * speed) / width;
  vec3 e = exp(-d * d) * exp(-ages * 0.55) * step(vec3(0.0), ages);
  return e.x + e.y + e.z;
}
`;

/** Stage space (face heights, y up, origin at the nose bridge) to clip space. */
const PLACE = /* glsl */ `
// Two triangles covering a square, by vertex number.
const vec2 CORNER[6] = vec2[6](vec2(-1.0, -1.0), vec2(1.0, -1.0), vec2(-1.0, 1.0),
                               vec2(-1.0, 1.0), vec2(1.0, -1.0), vec2(1.0, 1.0));
uniform vec4 uView; // scale x, scale y, offset x, offset y
vec4 place(vec3 p) {
  float w = 1.0 - p.z * 0.16;
  return vec4(p.xy * uView.xy + uView.zw * w, -0.5 * p.z * w, w);
}
`;

/** Backdrop: the dimmed camera picture as heat, or a drawn bust for a simulated person. */
export const BACK_V = `${COMMON}
uniform vec4 uView;
out vec2 vP;
void main() {
  vec2 c = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0;
  vP = (c - uView.zw) / uView.xy;
  gl_Position = vec4(c, 0.0, 1.0);
}`;
export const BACK_F = `${COMMON}
in vec2 vP;
out vec4 o;
uniform sampler2D uVideo;
uniform float uHasVideo, uShow, uTime, uAir;
uniform vec4 uFrame; // image uv = vP * uFrame.xy + uFrame.zw
uniform float uTilt;
float ell(vec2 p, vec2 c, vec2 r) { return length((p - c) / r) - 1.0; }
float smin(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }
void main() {
  vec3 c = vec3(0.0);
  float fade = smoothstep(1.35, 0.35, length(vP * vec2(1.0, 0.8) - vec2(0.0, -0.1)));
  if (uHasVideo > 0.5) {
    vec2 uv = vP * uFrame.xy + uFrame.zw;
    if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) {
      float l = dot(texture(uVideo, uv).rgb, vec3(0.3, 0.59, 0.11));
      vec2 px = vec2(1.0) / vec2(textureSize(uVideo, 0));
      float gx = dot(texture(uVideo, uv + vec2(px.x * 2.0, 0.0)).rgb - texture(uVideo, uv - vec2(px.x * 2.0, 0.0)).rgb, vec3(0.33));
      float gy = dot(texture(uVideo, uv + vec2(0.0, px.y * 2.0)).rgb - texture(uVideo, uv - vec2(0.0, px.y * 2.0)).rgb, vec3(0.33));
      // Melt the picture's own edges into the dark, so no rectangle shows.
      vec2 rimOff = smoothstep(vec2(0.0), vec2(0.16), uv) * smoothstep(vec2(0.0), vec2(0.16), 1.0 - uv);
      c = heat(0.06 + 0.3 * l * l + 0.55 * length(vec2(gx, gy))) * 0.85 * rimOff.x * rimOff.y;
    }
  } else {
    float ca = cos(uTilt), sa = sin(uTilt);
    vec2 q = vP - vec2(0.0, -0.45);
    q = mat2(ca, -sa, sa, ca) * q + vec2(0.0, -0.45);
    float head = ell(q, vec2(0.0, 0.08), vec2(0.47, 0.6));
    float ears = ell(vec2(abs(q.x), q.y), vec2(0.47, 0.02), vec2(0.05, 0.13));
    float neck = max(abs(vP.x) - 0.2 - 0.05 * smoothstep(-0.5, -0.9, vP.y), vP.y + 0.35);
    float lift = 0.012 * uAir;
    float sh = vP.y - (-0.78 + lift - 0.55 * pow(abs(vP.x), 2.4));
    float d = smin(smin(min(head, ears) * 0.42, neck, 0.06), sh, 0.12);
    float inside = smoothstep(0.012, -0.012, d);
    float rim = exp(-pow(abs(d) / 0.03, 1.0)) * smoothstep(0.02, -0.01, d);
    float shade = 0.05 + 0.07 * smoothstep(0.6, -0.4, vP.y) * smoothstep(-0.5, 0.5, vP.x + 0.3);
    c = heat(shade + 0.17 * rim) * inside;
    c *= smoothstep(-1.55, -0.7, vP.y);
  }
  c += (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * 0.012;
  o = vec4(max(c, 0.0) * fade * uShow, 1.0);
}`;

/** The face itself. */
export const FACE_V = `${COMMON}${PLACE}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aSkin; // heat, brow, distance from gem, edge
layout(location = 3) in vec2 aUv;
layout(location = 4) in vec3 aRest;
out vec3 vN, vRest;
out vec4 vSkin;
out vec2 vUv, vAt;
void main() {
  vN = aNormal; vSkin = aSkin; vUv = aUv; vRest = aRest; vAt = aPos.xy;
  gl_Position = place(aPos);
}`;
export const FACE_F = `${COMMON}
in vec3 vN, vRest;
in vec4 vSkin;
in vec2 vUv, vAt;
uniform vec3 uIris[2]; // centre and radius, stage space
out vec4 o;
uniform sampler2D uVideo;
uniform float uHasVideo, uShow, uTime, uTrust;
uniform vec3 uBeats;
uniform int uPart;
void main() {
  vec3 n = normalize(vN);
  float facing = clamp(n.z, 0.0, 1.0);
  float light = 0.5 + 0.5 * dot(n, normalize(vec3(-0.45, 0.55, 0.75)));
  float rim = pow(1.0 - facing, 1.6);
  float h = 0.02 + 0.44 * vSkin.x * (0.3 + 0.95 * light) + 0.52 * rim;
  if (uHasVideo > 0.5) {
    float l = dot(texture(uVideo, vUv).rgb, vec3(0.3, 0.59, 0.11));
    h = 0.1 + 0.62 * smoothstep(0.08, 0.92, l) + 0.16 * vSkin.x + 0.2 * rim;
  } else h -= 0.2 * vSkin.y;
  // Blood arriving: a soft wave that starts at the gem and washes outward.
  float beat = beatLight(vSkin.z, uBeats, 1.5, 0.16) * uTrust;
  h += 0.2 * beat;
  // Height lines, like a survey map of the face.
  float lines = vRest.z * 2.5;
  float w = fwidth(lines);
  float f = abs(fract(lines - 0.5) - 0.5) / w;
  // Lines crowd together where the face curves away; fade them there instead of letting them merge.
  float line = (1.0 - smoothstep(0.2, 1.1, f)) * smoothstep(0.42, 0.12, w);
  float bold = step(0.5, fract(floor(lines + 0.5) * 0.25 + 0.01) * 4.0 < 1.0 ? 1.0 : 0.0);
  vec3 c = heat(h) + heat(min(1.0, h + 0.4)) * line * (0.13 + 0.2 * bold + 0.55 * beat);
  if (uPart == 1) {
    // Eyes: dark whites, a lit iris with fine spokes, a true black pupil. The lids do the clipping.
    vec3 k = vRest.x < 0.0 ? uIris[0] : uIris[1];
    vec2 q = (vAt - k.xy) / max(k.z, 1e-4);
    float d = length(q);
    float spokes = 0.86 + 0.14 * cos(atan(q.y, q.x) * 18.0);
    float iris = smoothstep(1.02, 0.94, d) * smoothstep(0.34, 0.42, d);
    float ring = exp(-pow((d - 0.94) / 0.13, 2.0));
    c = heat(0.1 + 0.1 * light);
    c = mix(c, heat(0.45 + 0.4 * (1.0 - d) + 0.12 * beat) * spokes, iris);
    c = mix(c, vec3(0.0), smoothstep(0.42, 0.34, d));
    c += heat(0.95) * (0.6 * ring + 0.7 * exp(-dot(q - vec2(-0.3, 0.34), q - vec2(-0.3, 0.34)) * 34.0));
  }
  if (uPart == 2) c = heat(0.03);
  float edge = smoothstep(0.02, 0.3, vSkin.w);
  o = vec4(c * edge * uShow, edge * uShow);
}`;

/** Branches: one instance per segment, widened in screen space. */
const SWAY = /* glsl */ `
uniform mat3 uFast, uSlow; // head rotation now, and a lagging copy for the far ends
uniform vec2 uLean;        // where the head is, and where it was
uniform vec2 uLeanSlow;
uniform float uTime, uAir, uPx, uAspect;
vec3 sway(vec3 p, float s) {
  float far = smoothstep(0.0, 0.9, s);
  vec3 q = mix(uFast * p, uSlow * p, far);
  q.xy += mix(uLean, uLeanSlow, far);
  float t = uTime * 0.42;
  vec2 w = vec2(sin(p.y * 4.1 + t * 1.3 + p.x * 1.7) + 0.6 * sin(p.x * 6.3 - t * 1.9),
                cos(p.x * 3.7 - t * 1.1 + p.y * 2.1) + 0.6 * sin(p.y * 5.9 + t * 1.6));
  q.xy += w * 0.016 * s * (0.35 + s);
  q.xy *= 1.0 + 0.028 * uAir * min(s, 1.2);
  return q;
}
`;
export const TWIG_V = `${COMMON}${PLACE}${SWAY}
layout(location = 0) in vec4 aA; // point a, distance a
layout(location = 1) in vec4 aB;
layout(location = 2) in vec4 aGrow; // birth, duration, start and end of this piece along the branch
layout(location = 3) in vec4 aInk; // colour, width in px
layout(location = 4) in vec2 aKind; // dimness, fade time
uniform vec3 uBeats;
uniform float uTrust;
out vec4 vC;
out float vSide;
void main() {
  float g = clamp((uTime - aGrow.x) / aGrow.y, 0.0, 1.0);
  g = 1.0 - pow(1.0 - g, 2.6);
  float span = aGrow.w - aGrow.z;
  float part = clamp((g - aGrow.z) / span, 0.0, 1.0);
  float end = CORNER[gl_VertexID % 6].x * 0.5 + 0.5;
  float side = CORNER[gl_VertexID % 6].y;
  vec4 pa = place(sway(aA.xyz, aA.w));
  vec4 pb = place(sway(mix(aA.xyz, aB.xyz, part), mix(aA.w, aB.w, part)));
  vec2 a = pa.xy / pa.w, b = pb.xy / pb.w;
  vec2 dir = (b - a) * vec2(uAspect, 1.0);
  float len = length(dir);
  vec2 nrm = len > 1e-6 ? vec2(-dir.y, dir.x) / len : vec2(0.0);
  float s = mix(aA.w, aB.w, end * part);
  float px = (aInk.w + 0.9) * uPx;
  vec2 p = mix(a, b, end) + nrm * side * px / vec2(uAspect, 1.0);
  float beat = beatLight(s + 0.35, uBeats, 1.5, 0.12) * uTrust;
  float young = 1.0 - smoothstep(0.0, 2.2, uTime - aGrow.x - aGrow.y);
  float glow = aKind.x * (0.62 + 0.28 * young) + 0.75 * beat;
  vC = vec4(aInk.rgb * glow, 1.0) * step(0.0001, part);
  vSide = side * (aInk.w + 0.9);
  gl_Position = part > 0.0 ? vec4(p, 0.0, 1.0) : vec4(2.0, 2.0, 0.0, 1.0);
}`;
export const TWIG_F = `${COMMON}
in vec4 vC;
in float vSide;
out vec4 o;
uniform float uShow;
void main() {
  float a = 1.0 - smoothstep(0.1, 0.95, abs(vSide));
  o = vec4(vC.rgb * a * uShow, 0.0);
}`;

/** Dots at the ends of twigs. */
export const DOT_V = `${COMMON}${PLACE}${SWAY}
layout(location = 0) in vec4 aP; // point, distance
layout(location = 1) in vec4 aGrow; // birth, duration, radius, hollow
layout(location = 2) in vec3 aInk;
uniform vec3 uBeats;
uniform float uTrust, uUnit;
out vec2 vQ;
out vec3 vC;
out float vHollow, vR;
void main() {
  vec2 c = CORNER[gl_VertexID % 6];
  float age = uTime - aGrow.x - aGrow.y * 0.72;
  float pop = clamp(age / 0.45, 0.0, 1.0);
  pop = pop < 1.0 ? pop * (1.0 + 0.9 * sin(pop * 3.14159)) : 1.0;
  float beat = beatLight(aP.w + 0.35, uBeats, 1.5, 0.14) * uTrust;
  float young = 1.0 - smoothstep(0.0, 2.5, age);
  vR = max(aGrow.z * uUnit, 1.6) * pop * (1.0 + 0.45 * beat);
  float quad = vR * 3.4 + 2.0;
  vec4 p = place(sway(aP.xyz, aP.w));
  vec2 xy = p.xy / p.w + c * quad * uPx / vec2(uAspect, 1.0);
  vQ = c * quad;
  vC = aInk * (0.78 + 0.5 * beat + 0.35 * young);
  vHollow = aGrow.w;
  gl_Position = pop > 0.0 ? vec4(xy, 0.0, 1.0) : vec4(2.0, 2.0, 0.0, 1.0);
}`;
export const DOT_F = `${COMMON}
in vec2 vQ;
in vec3 vC;
in float vHollow, vR;
out vec4 o;
uniform float uShow;
void main() {
  float d = length(vQ);
  float disc = 1.0 - smoothstep(vR - 0.75, vR + 0.75, d);
  float ring = disc - (1.0 - smoothstep(vR - 2.1, vR - 0.9, d));
  float body = mix(disc, ring, vHollow);
  float halo = exp(-pow(d / (vR * 1.5 + 0.6), 1.6)) * 0.28;
  vec3 c = vC * (body + halo);
  // Solid body, additive halo: dots cover the lines behind them but still glow.
  o = vec4(c, body * 0.9) * uShow;
}`;

/** The gem between the eyebrows, where the pulse is read best. */
export const MARK_V = `${COMMON}${PLACE}
layout(location = 0) in vec4 aP; // point, radius in face heights
layout(location = 1) in vec4 aC; // colour, spare
uniform float uPx, uAspect, uUnit;
out vec2 vQ;
out vec4 vC;
out float vR;
void main() {
  vec2 c = CORNER[gl_VertexID % 6];
  vR = aP.w * uUnit;
  float quad = vR * 9.0 + 3.0;
  vec4 p = place(aP.xyz);
  vQ = c * quad;
  vC = aC;
  gl_Position = vec4(p.xy / p.w + c * quad * uPx / vec2(uAspect, 1.0), 0.0, 1.0);
}`;
export const MARK_F = `${COMMON}
in vec2 vQ;
in vec4 vC;
in float vR;
out vec4 o;
uniform float uShow, uTime, uGem;
void main() {
  float d = length(vQ);
  float a = 0.0;
  float solid = 0.0;
  // A cut stone that flares on each beat.
  float ang = atan(vQ.y, vQ.x);
  float facet = vR * (0.86 + 0.14 * cos(ang * 6.0));
  float body = 1.0 - smoothstep(facet - 0.8, facet + 0.8, d);
  float cut = 0.55 + 0.45 * cos(ang * 6.0 + 0.6) * smoothstep(vR * 0.3, vR, d);
  float flare = exp(-d / (vR * (0.8 + 1.1 * uGem)));
  float star = exp(-abs(vQ.x) / (vR * 0.1)) * exp(-abs(vQ.y) / (vR * (0.5 + 2.2 * uGem)));
  star += exp(-abs(vQ.y) / (vR * 0.1)) * exp(-abs(vQ.x) / (vR * (0.4 + 3.0 * uGem)));
  a = body * cut * (0.8 + 0.6 * uGem) + flare * (0.35 + 0.6 * uGem) + star * uGem * 0.8;
  solid = body * 0.7;
  o = vec4(vC.rgb * a, solid) * uShow;
}`;
