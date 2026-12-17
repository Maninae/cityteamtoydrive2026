// Client coordinates <-> scene, shared by the tap handler and the public hitTest / projectToClient.
// Everything is measured in CSS px from getBoundingClientRect, never the drawing-buffer size, and uses
// the camera's current projection (lens shift and photo zoom included). Stateless.
import * as THREE from "three";

/** World-space ray (THREE.Ray) through a client point, exactly as a tap builds it. */
export function rayFromClient(canvas, camera, clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -(((clientY - rect.top) / rect.height) * 2 - 1));
  const raycaster = new THREE.Raycaster();
  camera.updateMatrixWorld();
  raycaster.setFromCamera(ndc, camera);
  return raycaster.ray.clone();
}

/** Client coordinates of a scene point: { x, y, inFront } (inFront: between the near and far planes). */
export function projectPointToClient(canvas, camera, position) {
  const rect = canvas.getBoundingClientRect();
  camera.updateMatrixWorld();
  const world = new THREE.Vector3().fromArray(position);
  const depth = -world.clone().applyMatrix4(camera.matrixWorldInverse).z;
  const projected = world.project(camera);
  return {
    x: rect.left + ((projected.x + 1) / 2) * rect.width,
    y: rect.top + ((1 - projected.y) / 2) * rect.height,
    inFront: depth > camera.near && depth < camera.far,
  };
}
