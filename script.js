import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { geoCentroid } from "https://cdn.jsdelivr.net/npm/d3-geo@3/+esm";
import { feature } from "topojson-client";

const canvas = document.querySelector("#globe");
const tooltip = document.querySelector("#tooltip");
const panel = document.querySelector("#countryPanel");
const status = document.querySelector("#status");
const resetButton = document.querySelector("#resetView");
const autoRotate = document.querySelector("#autoRotate");

const radius = 2.15;
const countryGroup = new THREE.Group();
const flagGroup = new THREE.Group();
const pointer = new THREE.Vector2();
const raycaster = new THREE.Raycaster();
const pickables = [];
let hoveredCountry = null;

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: false,
  powerPreference: "high-performance",
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x02040a, 0.08);

const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
camera.position.set(0, 0.35, 6.3);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.enablePan = false;
controls.minDistance = 3.1;
controls.maxDistance = 10;
controls.rotateSpeed = 0.55;
controls.zoomSpeed = 0.75;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.45;

const ambient = new THREE.AmbientLight(0x7fa7ff, 1.25);
scene.add(ambient);

const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.position.set(5, 2, 4);
scene.add(sun);

const rim = new THREE.DirectionalLight(0x5be4ff, 1.5);
rim.position.set(-5, 1, -3);
scene.add(rim);

const earth = createEarth();
scene.add(earth, countryGroup, flagGroup, createAtmosphere(), createStars());

init();

async function init() {
  resize();
  window.addEventListener("resize", resize);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerleave", clearHover);
  window.addEventListener("click", onClick);
  resetButton.addEventListener("click", resetView);
  autoRotate.addEventListener("change", () => {
    controls.autoRotate = autoRotate.checked;
  });

  try {
    const countries = await loadCountries();
    buildCountryMeshes(countries);
    status.textContent = `${countries.length} countries loaded`;
  } catch (error) {
    console.error(error);
    status.textContent = "Could not load live borders. Showing demo markers.";
    buildFallbackMarkers();
  }

  renderer.setAnimationLoop(render);
}

function createEarth() {
  const texture = new THREE.CanvasTexture(drawEarthTexture());
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();

  const geometry = new THREE.SphereGeometry(radius, 128, 96);
  const material = new THREE.MeshStandardMaterial({
    map: texture,
    roughness: 0.95,
    metalness: 0.02,
  });
  return new THREE.Mesh(geometry, material);
}

function drawEarthTexture() {
  const canvasTexture = document.createElement("canvas");
  canvasTexture.width = 2048;
  canvasTexture.height = 1024;
  const ctx = canvasTexture.getContext("2d");

  const ocean = ctx.createLinearGradient(0, 0, 2048, 1024);
  ocean.addColorStop(0, "#0b3f7b");
  ocean.addColorStop(0.45, "#0a6b8c");
  ocean.addColorStop(1, "#09234f");
  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, 2048, 1024);

  ctx.globalAlpha = 0.26;
  for (let i = 0; i < 1800; i += 1) {
    const x = Math.random() * 2048;
    const y = Math.random() * 1024;
    const size = Math.random() * 2.5 + 0.6;
    ctx.fillStyle = i % 4 === 0 ? "#9af0c6" : "#e8d68a";
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  ctx.strokeStyle = "rgba(255,255,255,0.12)";
  ctx.lineWidth = 1;
  for (let lat = -60; lat <= 60; lat += 30) {
    const y = ((90 - lat) / 180) * 1024;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(2048, y);
    ctx.stroke();
  }
  for (let lon = -150; lon <= 180; lon += 30) {
    const x = ((lon + 180) / 360) * 2048;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 1024);
    ctx.stroke();
  }

  return canvasTexture;
}

function createAtmosphere() {
  const geometry = new THREE.SphereGeometry(radius * 1.025, 96, 64);
  const material = new THREE.MeshBasicMaterial({
    color: 0x6edfff,
    transparent: true,
    opacity: 0.13,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
  });
  return new THREE.Mesh(geometry, material);
}

function createStars() {
  const geometry = new THREE.BufferGeometry();
  const positions = [];
  const colors = [];
  const palette = [new THREE.Color("#ffffff"), new THREE.Color("#9fd7ff"), new THREE.Color("#ffdca3")];

  for (let i = 0; i < 3000; i += 1) {
    const direction = new THREE.Vector3().randomDirection();
    const distance = THREE.MathUtils.randFloat(18, 58);
    positions.push(direction.x * distance, direction.y * distance, direction.z * distance);
    const color = palette[Math.floor(Math.random() * palette.length)];
    colors.push(color.r, color.g, color.b);
  }

  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  return new THREE.Points(
    geometry,
    new THREE.PointsMaterial({
      size: 0.045,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
    }),
  );
}

async function loadCountries() {
  const [atlasResponse, codesResponse] = await Promise.all([
    fetch("https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json"),
    fetch("https://cdn.jsdelivr.net/npm/world-atlas@2/country-codes.csv"),
  ]);

  if (!atlasResponse.ok || !codesResponse.ok) {
    throw new Error("Country data request failed");
  }

  const atlas = await atlasResponse.json();
  const codes = parseCountryCodes(await codesResponse.text());
  const geojson = feature(atlas, atlas.objects.countries);

  return geojson.features
    .map((country) => {
      const codeRecord = codes.get(String(country.id).padStart(3, "0"));
      const iso2 = codeRecord?.alpha2 || "";
      const name = codeRecord?.name || country.properties.name || "Unknown country";
      return {
        ...country,
        properties: {
          ...country.properties,
          name,
          iso2,
          flag: iso2ToFlag(iso2),
        },
      };
    })
    .filter((country) => country.properties.name !== "Antarctica");
}

function parseCountryCodes(csv) {
  const rows = csv.trim().split(/\r?\n/);
  const headers = rows.shift().split(",");
  const index = Object.fromEntries(headers.map((header, i) => [header, i]));
  const records = new Map();

  for (const row of rows) {
    const columns = row.split(",");
    records.set(columns[index["country-code"]], {
      name: columns[index.name],
      alpha2: columns[index["alpha-2"]],
    });
  }
  return records;
}

function buildCountryMeshes(countries) {
  for (const country of countries) {
    const meshes = createCountryMeshes(country);
    for (const mesh of meshes) {
      countryGroup.add(mesh);
      pickables.push(mesh);
    }
    addFlagLabel(country);
  }
}

function createCountryMeshes(country) {
  const polygons =
    country.geometry.type === "Polygon"
      ? [country.geometry.coordinates]
      : country.geometry.coordinates;
  const meshes = [];
  const color = colorFromCode(country.properties.iso2 || country.properties.name);

  for (const polygon of polygons) {
    const outerRing = polygon[0];
    if (!outerRing || outerRing.length < 3) continue;

    const vertices = outerRing.map(([lon, lat]) => lonLatToVector3(lon, lat, radius * 1.006));
    const center = vertices.reduce((sum, vertex) => sum.add(vertex), new THREE.Vector3()).normalize().multiplyScalar(radius * 1.006);
    const positions = [];

    for (let i = 0; i < vertices.length - 1; i += 1) {
      positions.push(center.x, center.y, center.z);
      positions.push(vertices[i].x, vertices[i].y, vertices[i].z);
      positions.push(vertices[i + 1].x, vertices[i + 1].y, vertices[i + 1].z);
    }

    if (!positions.length) continue;

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();

    const material = new THREE.MeshStandardMaterial({
      color,
      transparent: true,
      opacity: 0.48,
      roughness: 0.7,
      metalness: 0,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData.country = country.properties;
    mesh.userData.baseColor = color.clone();
    meshes.push(mesh);

    const lineGeometry = new THREE.BufferGeometry().setFromPoints(vertices);
    const line = new THREE.Line(
      lineGeometry,
      new THREE.LineBasicMaterial({
        color: 0xc8f6ff,
        transparent: true,
        opacity: 0.22,
      }),
    );
    line.userData.country = country.properties;
    line.userData.isBorder = true;
    countryGroup.add(line);
  }

  return meshes;
}

function addFlagLabel(country) {
  const centroid = geoCentroid(country);
  if (!Number.isFinite(centroid[0]) || !Number.isFinite(centroid[1])) return;

  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(drawFlagSprite(country.properties.flag || "🏳")),
      transparent: true,
      depthWrite: false,
      depthTest: true,
    }),
  );
  sprite.position.copy(lonLatToVector3(centroid[0], centroid[1], radius * 1.09));
  sprite.scale.set(0.18, 0.13, 1);
  sprite.userData.country = country.properties;
  flagGroup.add(sprite);
  pickables.push(sprite);
}

function drawFlagSprite(flag) {
  const spriteCanvas = document.createElement("canvas");
  spriteCanvas.width = 128;
  spriteCanvas.height = 96;
  const ctx = spriteCanvas.getContext("2d");
  ctx.fillStyle = "rgba(3,8,18,0.78)";
  roundRect(ctx, 8, 10, 112, 76, 14);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.5)";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.font = "58px Apple Color Emoji, Segoe UI Emoji, Noto Color Emoji, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(flag, 64, 50);
  return spriteCanvas;
}

function roundRect(ctx, x, y, width, height, radiusValue) {
  ctx.beginPath();
  ctx.moveTo(x + radiusValue, y);
  ctx.arcTo(x + width, y, x + width, y + height, radiusValue);
  ctx.arcTo(x + width, y + height, x, y + height, radiusValue);
  ctx.arcTo(x, y + height, x, y, radiusValue);
  ctx.arcTo(x, y, x + width, y, radiusValue);
  ctx.closePath();
}

function lonLatToVector3(lon, lat, sphereRadius) {
  const phi = THREE.MathUtils.degToRad(90 - lat);
  const theta = THREE.MathUtils.degToRad(lon + 180);
  return new THREE.Vector3(
    -sphereRadius * Math.sin(phi) * Math.cos(theta),
    sphereRadius * Math.cos(phi),
    sphereRadius * Math.sin(phi) * Math.sin(theta),
  );
}

function iso2ToFlag(iso2) {
  if (!/^[A-Z]{2}$/.test(iso2)) return "🏳";
  return String.fromCodePoint(...[...iso2].map((letter) => 127397 + letter.charCodeAt(0)));
}

function colorFromCode(value) {
  let hash = 0;
  for (const char of value) hash = char.charCodeAt(0) + ((hash << 5) - hash);
  const hue = Math.abs(hash) % 360;
  return new THREE.Color(`hsl(${hue}, 76%, 57%)`);
}

function onPointerMove(event) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -(((event.clientY - rect.top) / rect.height) * 2 - 1);
  tooltip.style.left = `${event.clientX}px`;
  tooltip.style.top = `${event.clientY}px`;
  pickCountry();
}

function onClick() {
  if (hoveredCountry) controls.autoRotate = false;
  autoRotate.checked = controls.autoRotate;
}

function pickCountry() {
  raycaster.setFromCamera(pointer, camera);
  const hit = raycaster.intersectObjects(pickables, false)[0];
  const country = hit?.object.userData.country;

  if (!country || country === hoveredCountry) return;
  setHoveredCountry(country);
}

function setHoveredCountry(country) {
  hoveredCountry = country;

  for (const object of pickables) {
    if (object.isMesh && object.material?.color) {
      const active = object.userData.country === country;
      object.material.color.copy(active ? new THREE.Color(varColor("--accent-2")) : object.userData.baseColor);
      object.material.opacity = active ? 0.86 : 0.48;
    }
  }

  tooltip.innerHTML = `<span class="flag-swatch">${country.flag}</span><strong>${country.name}</strong>`;
  tooltip.classList.add("visible");
  panel.innerHTML = `
    <div class="country-card">
      <div class="country-flag">${country.flag}</div>
      <div>
        <div class="country-name">${country.name}</div>
        <div class="country-meta">${country.iso2 ? `ISO code ${country.iso2}` : "Country boundary loaded"}</div>
      </div>
    </div>
  `;
}

function clearHover() {
  hoveredCountry = null;
  tooltip.classList.remove("visible");
  for (const object of pickables) {
    if (object.isMesh && object.material?.color) {
      object.material.color.copy(object.userData.baseColor);
      object.material.opacity = 0.48;
    }
  }
}

function varColor(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function resetView() {
  camera.position.set(0, 0.35, 6.3);
  controls.target.set(0, 0, 0);
  controls.autoRotate = autoRotate.checked;
  controls.update();
}

function resize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
}

function render() {
  controls.update();
  flagGroup.children.forEach((sprite) => {
    const normal = sprite.position.clone().normalize();
    const cameraDirection = camera.position.clone().sub(sprite.position).normalize();
    sprite.visible = normal.dot(cameraDirection) > -0.05;
  });
  renderer.render(scene, camera);
}

function buildFallbackMarkers() {
  const fallback = [
    { properties: { name: "United States", iso2: "US", flag: "🇺🇸" }, geometry: { type: "Point", coordinates: [-98, 39] } },
    { properties: { name: "Brazil", iso2: "BR", flag: "🇧🇷" }, geometry: { type: "Point", coordinates: [-52, -10] } },
    { properties: { name: "India", iso2: "IN", flag: "🇮🇳" }, geometry: { type: "Point", coordinates: [78, 22] } },
    { properties: { name: "Japan", iso2: "JP", flag: "🇯🇵" }, geometry: { type: "Point", coordinates: [138, 37] } },
    { properties: { name: "South Africa", iso2: "ZA", flag: "🇿🇦" }, geometry: { type: "Point", coordinates: [24, -29] } },
  ];

  for (const country of fallback) {
    addFlagLabel({
      ...country,
      type: "Feature",
    });
  }
}
