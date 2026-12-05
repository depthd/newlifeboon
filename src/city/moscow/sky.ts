import * as THREE from 'three';

/** The Moscow sky and weather belong to the map. The main game's camera and renderer own every frame. */
export function createMoscowSky(seed: number) {
  const group = new THREE.Group();
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1000, 28, 12),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      uniforms: { dusk: { value: 0 }, night: { value: 0 }, shift: { value: (seed % 97) / 13 } },
      vertexShader: `varying vec3 v;void main(){v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_Position.z=gl_Position.w;}`,
      fragmentShader: `varying vec3 v;uniform float shift;uniform float dusk;uniform float night;float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}void main(){vec3 d=normalize(v);float h=max(d.y,0.);vec2 p=d.xz/(h+.19)*2.5+shift;float c=.5*n(p)+.26*n(p*2.15)+.15*n(p*4.2)+.09*n(p*8.);vec3 horizon=vec3(.76,.79,.80);vec3 cloud=mix(vec3(.47,.53,.58),vec3(.86,.87,.86),smoothstep(.17,.8,c));vec3 day=mix(horizon,cloud,smoothstep(.02,.4,h));if(night>.5) {
        // Linear radiance for both the driver's direct render and the pedestrian OutputPass.
        vec3 dark=mix(vec3(.010,.012,.017),vec3(.002,.003,.006),smoothstep(.0,.48,h))*(.80+.35*c);
        gl_FragColor=vec4(dark,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      } else {
        gl_FragColor=vec4(mix(day,day*vec3(.39,.45,.56),dusk),1.);
      }}`,
    }),
  );
  // Shade clouds only where opaque land and buildings left the depth buffer clear.
  sky.renderOrder = 1000;
  group.add(sky);
  function setLight(mode: 'day' | 'evening' | 'night') {
    sky.material.uniforms.dusk.value = Number(mode === 'evening');
    sky.material.uniforms.night.value = Number(mode === 'night');
  }
  function update(x: number, y: number, z: number) {
    sky.position.set(x, y, z);
  }
  return { group, setLight, update };
}
