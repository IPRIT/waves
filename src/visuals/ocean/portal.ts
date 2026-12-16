import type { BeachProfile } from '../../types/waves';
import { localToLngLat } from './coast';
import { angle, FOV_MAP, RAD } from './waveTrain';

export interface Pose {
  x: number;
  y: number;
  z: number;
  yaw: number; // right from seaward
  pitch: number; // down from horizontal
  fov: number;
}

/** One camera expressed in both MapLibre Mercator and a Y-up local tangent frame.
 * Vertical FOV is shared. Range is the slant distance to the aim point, not height.
 * MapLibre projects z0 into a 512 CSS pixel square, independently of raster tile size.
 */
export function portal(beach: BeachProfile, viewportHeight: number) {
  const x = 0, z = -60, yaw = (beach.id==='nai-harn' ? -79 : 79) * RAD, pitch = 49 * RAD;
  const range = 2360;
  const eye = {
    x: x - Math.sin(yaw) * Math.cos(pitch) * range,
    y: Math.sin(pitch) * range,
    z: z + Math.cos(yaw) * Math.cos(pitch) * range,
    yaw, pitch, fov: FOV_MAP,
  };
  const metresPerPixel = 2 * range * Math.tan(FOV_MAP * RAD / 2) / Math.max(100,viewportHeight);
  const map = {
    center: localToLngLat(beach, x, z),
    bearing: angle(beach.facingDeg * RAD + yaw) / RAD,
    pitch: 90 - pitch / RAD,
    zoom: Math.log2((40075016.686 * Math.cos(beach.lat * RAD)) / (512 * metresPerPixel)),
  };
  return { eye, map };
}

export function approach(a: Pose, b: Pose, t: number, out: Pose) {
  // Exponential altitude makes the apparent speed roughly constant in screen space.
  const y0 = Math.max(.5, a.y), y1 = Math.max(.5, b.y);
  const h = y0 * Math.pow(y1 / y0, t);
  const k = Math.abs(y0-y1) < 1 ? t : (h-y0)/(y1-y0);
  out.x = a.x + (b.x-a.x) * k;
  out.z = a.z + (b.z-a.z) * k;
  out.y = a.y + (b.y-a.y) * k;
  out.pitch = a.pitch + (b.pitch - a.pitch) * t;
  out.yaw = a.yaw + angle(b.yaw - a.yaw) * t;
  out.fov = a.fov + (b.fov - a.fov) * t;
}

/** Inverse camera projection at the sea-level plane during the overlap. */
export function projectPose(beach:BeachProfile,height:number,p:Pose) {
  const pitch=Math.max(22*RAD,p.pitch);
  const targetDistance=p.y/Math.tan(pitch);
  const x=p.x+Math.sin(p.yaw)*targetDistance;
  const z=p.z-Math.cos(p.yaw)*targetDistance;
  const range=p.y/Math.sin(pitch);
  const px=range*2*Math.tan(p.fov*RAD*.5)/height;
  return {
    center:localToLngLat(beach,x,z),
    zoom:Math.log2(40075016.686*Math.cos(beach.lat*RAD)/(512*px)),
    pitch:90-pitch/RAD,bearing:angle(beach.facingDeg*RAD+p.yaw)/RAD,
  };
}
