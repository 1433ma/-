import * as THREE from 'three';
import { Water } from 'three/addons/objects/Water.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/* InfoIsland · 潮汐群岛：动态海面、群岛、生物与小船 */
(function () {
  const InfoScene = {};
  if (window.__pbrDiag === true || location.search.includes("pbrdiag=1")) window.__pbrDiag = { islands: [] };
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let scene, camera, renderer, clock, water, sky, sunLight;
  let aiRig = null;        // 中央 AI 火山口：悬浮核心、轨道环与能量脉冲
  let isCoarse = false;   // 触摸设备：降低渲染开销
  const sunVector = new THREE.Vector3();
  const fishSchools = [];
  let raycaster, pointer, hoveredId = null;
  let onSelectCb = null, onNewsCb = null, onStatusCb = null, onClassroomCb = null, onMajorCb = null, inited = false;
  let wildlifeLayer;
  let majorList = [];      // 鱼群承载的专业方向（与 SCHOOLS 一一对应）
  const _tagPos = new THREE.Vector3();
  let modelMat, glowMat, fishMat, cloudMat, proxyMat, terrainMat, cliffMat, seabedMat, shallowMat;
  let foamTexture = null;
  const causticUniform = { value: 0 };
  const windUniform = { value: 0 };   // 风的时钟：驱动植被摆动、旗帜飘动
  const waveUniform = { value: 0 };   // 波浪的时钟：海面起伏与 waterHeight() 用同一个时间，船只才真的「骑」在浪上
  const shoreUniform = { value: Array.from({ length: 20 }, () => new THREE.Vector4()) }; // x,z,岸线半径,启用
  const shoreFoams = [];              // 各岛岸边那圈会进退的浪花

  const islands = [];
  const colliders = [];   // 小船要避开的障碍：岛、码头、礁石、小艇、浮标、远帆
  const reefs = [];       // 鱼群要绕开的水域：岛与卫星礁
  const ripples = [];
  const birds = [];
  const fishes = [];
  const clouds = [];
  const floaters = [];     // 随波起伏的系泊小船、浮标、木筏
  const pickProxies = [];
  const models = {};
  const modelJobs = {};   /* 非 PBR 模型的加载承诺，供超时放行后迟到补挂 */
  const pbrModels = {};
  const PBR_SPEC = {
    "palm-tall": { h: 2.75, wind: .24 },
    "palm-leaning": { h: 2.65, wind: .22 },
    "palm-young": { h: 2.25, wind: .18 },
    "sea-almond": { h: 2.45, wind: .14 },
    "frangipani": { h: 2.1, wind: .12 },
    "hibiscus": { h: .85, wind: .055 },
    "boulder": { h: .62, wind: 0 },
    "garden-cottage": { h: 1.62, wind: 0 },
    "bungalow": { h: 1.52, wind: 0 },
  };
  const seaLife = {};
  const keys = new Set();
  let newsItems = [];
  let boat;
  let wakeTimer = 0;

  const target = new THREE.Vector3(0, 1.2, 0);
  const desTarget = target.clone();
  let theta = 0.62, phi = 0.96, radius = 64, overviewRadius = innerWidth < 700 ? 88 : 64;
  let desTheta = theta, desPhi = phi, desRadius = radius;
  let lastInteract = 0;

  /* 视觉主次：AI 大模型独占中央火山主岛；学习/科技/机会/生活是四座较大的副岛；
     其余十个分类组成外圈。所有坐标仍由 data.js 的 MODULES 顺序决定。 */
  const AI_LAYOUT = { x: 0, z: 0, r: 6.8, style: "ai", volcano: true };
  const MAIN_LAYOUT = [
    { x: -11.05, z: -11.05, r: 3.5, style: "village" },     // learning 免费学习资源
    { x: 11.05, z: -11.05, r: 3.6, style: "cliffs" },       // tech 科技前沿
    { x: -11.05, z: 11.05, r: 3.7, style: "harbor" },       // campus 校园机会
    { x: 11.05, z: 11.05, r: 3.5, style: "lighthouse" },    // life 生活服务
  ];
  /* 外圈十座主题小岛（半径约 29），顺序对应 notice … coding */
  const TOPIC_LAYOUT = [
    { x: 0, z: 29, r: 2.25, kind: "stall", rot: .4 },          // notice 奖助通知
    { x: 17.04, z: 23.46, r: 2.3, rot: 1.3 },                 // exam 考证考试
    { x: 27.58, z: 8.96, r: 2.25, rot: 2.6 },                 // english 英语学习
    { x: 27.58, z: -8.96, r: 2.3, kind: "beach", rot: 3.5 },  // club 社团文体
    { x: 17.04, z: -23.46, r: 2.3, rot: 4.4 },                // career 就业求职
    { x: 0, z: -29, r: 2.25, rot: 5.2 },                      // health 心理医疗
    { x: -17.04, z: -23.46, r: 2.3, rot: .9 },                // grad 考研升学
    { x: -27.58, z: -8.96, r: 2.25, rot: 2.1 },               // practice 实践双创
    { x: -27.58, z: 8.96, r: 2.3, kind: "stall", rot: 3 },    // market 二手失物
    { x: -17.04, z: 23.46, r: 2.25, rot: 4.9 },               // coding 编程入门
  ];
  /* 卫星礁放在内外两环之间的水道，不挡中央巡航圆 */
  const SATELLITES = [
    [6.43, 19.78, 1.0], [19.78, -6.43, 1.05], [-6.43, -19.78, 1.0], [-19.78, 6.43, 1.05],
  ];
  /* 浮标与木筏：中央主岛和副岛之间的开阔水道 */
  const BUOYS = [[0, 10.8], [10.8, 0], [0, -10.8], [-10.8, 0]];
  const RAFT = [0, -19.5];

  /* ---------- 模型规格：h=高 l=长(z) w=宽(x) 为归一化后的世界尺寸 ---------- */
  const MODEL_SPEC = {
    palm1: { h: 2.5 }, palm2: { h: 2.1 }, palm3: { h: 2.3 }, palm4: { h: 2.2 },
    tree1: { h: 2.3 }, tree2: { h: 2.6 },
    bush: { h: .6 }, bush2: { h: .55 }, bushberry: { h: .6 },
    plant: { h: .3 }, plant3: { h: .5 }, grass: { h: .42 }, grassshort: { h: .26 }, flowers: { h: .42 },
    rock1: { h: .45 }, rock2: { h: .38 }, rock3: { h: .42 }, rock4: { h: .42 },
    rockmoss: { h: .4 }, rockmoss2: { h: .4 }, rockmoss3: { h: .36 },
    dock: { l: 5.2, y0: 5.6 }, dockwide: { l: 5.2, y0: 5.6 },
    crate: { h: .4 }, torch_fire: { h: 1.5 }, sign: { h: .85 }, star: { w: .36, flat: true },
    tent: { h: 1.1 }, bonfire_fire: { h: .95 }, woodlog: { w: 1.1 }, fishingrod: { h: 1.3 },
    flag: { h: 2.0 }, fence: { w: 1.3 },
    rowboat: { l: 2.3 }, lifeboat: { l: 1.5 }, boat_sail: { l: 2.7 }, sailship: { l: 7.5 }, raft: { l: 2.6 },
    cloud1: { w: 7, anchor: "center" }, cloud2: { w: 8, anchor: "center" },
    cloud3: { w: 6, anchor: "center" }, cloud4: { w: 10, anchor: "center" },
    clownfish: { l: .78, anchor: "center" }, yellowtang: { l: .7, anchor: "center" },
    bluetang: { l: .72, anchor: "center" }, koi: { l: .8, anchor: "center" },
    goldfish: { l: .85, anchor: "center" }, butterflyfish: { l: .75, anchor: "center" },
    moorish: { l: .75, anchor: "center" }, royalgramma: { l: .72, anchor: "center" },
    dolphin: { l: 2.7, anchor: "center" }, whale: { l: 6.4, anchor: "center" }, shark: { l: 3.3, anchor: "center" },
  };
  /* 明亮卡通色：先按材质名取基础色，再按模型覆盖 */
  const BASE_COLORS = {
    Wood: "#C99B6A", LightWood: "#E6C08A", DarkWood: "#9A623F", Brown: "#C98F58", DarkBrown: "#9C6B3F",
    Green: "#7BD15B", DarkGreen: "#3FA65A", Rock: "#A39E92", White: "#FFFFFF", Black: "#2E3338",
    String: "#F6E8C8", LightGrey: "#B9C2C9", Yellow: "#FFC24A", Fire: "#FF9A2E", Sail: "#FFFDF5",
    Steel: "#9FB3BC", Fabric: "#FFFDF5", DarkRed: "#B93A34", Red: "#F0554A", Berry: "#FF5A6E",
    Cyan: "#FF8FB1", Eyes: "#101820", Coconuts: "#8A5A3C", BrightYellow: "#E3B574", LightRed: "#F2765A",
    Top: "#6FA8DC", Bottom: "#F2FAFF",
  };
  const MODEL_COLORS = {
    palm1: { Wood: "#C99B6A", Green: "#7BD15B", DarkGreen: "#3FA65A", Coconuts: "#8A5A3C" },
    palm2: { Wood: "#C99B6A", Green: "#86D466", DarkGreen: "#48B060", Coconuts: "#8A5A3C" },
    palm3: { Wood: "#C99B6A", Green: "#7BD15B", DarkGreen: "#3FA65A", Coconuts: "#8A5A3C" },
    palm4: { Wood: "#C99B6A", Green: "#86D466", DarkGreen: "#48B060", Coconuts: "#8A5A3C" },
    bush: { Green: "#6CCB5E" }, bush2: { Green: "#86D466" },
    bushberry: { Green: "#5FC25B", Berry: "#FF5A6E" },
    plant: { Green: "#7FD36A" }, plant3: { DarkGreen: "#4FB870" },
    grass: { Green: "#93DD6E" }, grassshort: { Green: "#A4E27C" },
    flowers: { Green: "#6CCB5E", Cyan: "#FF8FB1", Yellow: "#FFD34D" },
    rock2: { Rock: "#B2AC9E" }, rock3: { Rock: "#979DA3" }, rock4: { Rock: "#B7B0A2" },
    rockmoss: { Rock: "#9DA1A3", Green: "#7CCB62" }, rockmoss2: { Rock: "#A7AAA8", Green: "#86D466" },
    rockmoss3: { Rock: "#9DA1A3", Green: "#7CCB62" },
    tree1: { Wood: "#B98659", Green: "#58C26A" }, tree2: { Wood: "#B98659", Green: "#4FBF7A" },
    dock: { Wood: "#B07A4E", LightWood: "#E6C08A", String: "#F6E8C8" },
    dockwide: { Wood: "#B07A4E", LightWood: "#E6C08A", String: "#F6E8C8" },
    crate: { DarkBrown: "#9C6B3F", Brown: "#D9A868" },
    torch_fire: { DarkWood: "#9C6B3F", LightGrey: "#B9C2C9", Yellow: "#FFC24A", Fire: "#FF9A2E" },
    sign: { Brown: "#C98F58" }, star: { Yellow: "#FF7F6A" }, fence: { Brown: "#E0BB88" },
    tent: { DarkWood: "#A9744A", Black: "#3A4046", Green: "#F2765A", LightGreen: "#FFF1D6" },
    bonfire_fire: { Wood: "#A9744A", LightWood: "#D9A86C", Fire: "#FFA62B" },
    rowboat: { DarkWood: "#3F8F86", Wood: "#D9A86C" },
    lifeboat: { Red: "#F0554A", Black: "#2E3338", White: "#FFF7EA", DarkRed: "#B93A34" },
    boat_sail: { DarkWood: "#9A623F", LightWood: "#F4D6A6", Sail: "#FFFDF5", Steel: "#9FB3BC" },
    sailship: { Wood: "#B07A4E", Fabric: "#FFFDF5", LightWood: "#E6C08A", DarkWood: "#8A5A3C", DarkRed: "#E0483C" },
    raft: { BrightYellow: "#E3B574", Black: "#4A4F55" },
    woodlog: { Wood: "#B07A4E", LightWood: "#E6C08A" }, fishingrod: { Wood: "#C98F58" },
    flag: { Brown: "#9C6B3F", LightRed: "#F2765A" },
    clownfish: { Clownfish_Main: "#FF7A1A", Clownfish_Dark: "#2B2118", Clownfish_Light: "#FFFFFF" },
    yellowtang: { YellowTang_Main: "#FFD23F", YellowTang_Fins: "#FFF0A0" },
    bluetang: { BlueTang_Main: "#2F8CFF", BlueTang_Dark: "#1B2A4A", BlueTang_Fins: "#FFD23F" },
    koi: { Koi_Main: "#FF5A36", Koi_Light: "#FFFFFF", Koi_Dark: "#2A2A2A", Koi_Fins: "#FFD9C7" },
    goldfish: { Goldfish_Main: "#FF8A1F", Goldfish_Light: "#FFE08A", Goldfish_Fins: "#FFB347", "Material.016": "#FF8A1F" },
    butterflyfish: { Butterfly_Main: "#FFF7E0", Butterfly_Light: "#FFC83D", Butterfly_Dark: "#2B2B33" },
    moorish: { MoorishIdol_Main: "#FFFDF5", MoorishIdol_Dark: "#2B2B33" },
    royalgramma: { RoyalGramma_Main: "#B45CE6", RoyalGramma_Light: "#FFC83D", RoyalGramma_Fins: "#FF8A3D" },
    dolphin: { Top: "#6FA8DC", Bottom: "#F2FAFF" },
    whale: { Top: "#4E79C7", Bottom: "#F4F8FB" },
    shark: { Top: "#7C93A8", Bottom: "#F2F6F8" },
  };
  const PALMS = ["palm-tall", "palm-leaning", "palm-young"];
  const BUSHES = ["hibiscus", "bush2", "bushberry"];
  const GRASSES = ["grass", "grassshort"];
  const ROCKS = ["boulder", "rock2", "rock3", "rock4", "rockmoss", "rockmoss2", "rockmoss3"];

  function colorFor(name, matName) {
    const own = MODEL_COLORS[name];
    return (own && own[matName]) || BASE_COLORS[matName] || "#CFCFCF";
  }

  InfoScene.init = async function ({ canvas, islands: list, news, majors, onSelect, onNews, onStatus, onClassroom, onMajor }) {
    if (inited) return;
    inited = true;
    onSelectCb = onSelect;
    onNewsCb = onNews || null;
    onStatusCb = onStatus || function () {};
    onClassroomCb = onClassroom || null;
    onMajorCb = onMajor || null;
    newsItems = news || [];
    majorList = majors || [];
    wildlifeLayer = document.getElementById("wildlifeLayer");

    const w = innerWidth, h = innerHeight;
    isCoarse = window.matchMedia("(pointer: coarse)").matches;
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance", preserveDrawingBuffer: !!window.__pbrDiag });
    renderer.setPixelRatio(Math.min(devicePixelRatio, isCoarse ? 1.5 : 1.8));
    renderer.setSize(w, h);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    /* 植被、船和云也在摆动，阴影需要随时间更新；隔一帧重画以兼顾移动端 */
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;

    scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0xCFE8E8, 145, 350);
    const portrait = w < 700;   // 竖屏手机：加大视角、拉远相机，尽量多看到几座岛
    camera = new THREE.PerspectiveCamera(portrait ? 58 : 48, w / h, 0.1, 20000);
    if (portrait) { radius = desRadius = overviewRadius; }

    setupAtmosphere();
    buildWater();
    buildSeabed();
    /* 远山在总览中会抢走主体并在水面形成大块倒影，暂不放入活动群岛 */

    const loading = document.getElementById("loading");
    await loadModels(loading);
    initMaterials();

    buildIslands(list);
    buildClouds();
    buildBoat();
    buildFishSchools();
    buildWildlife();
    buildSeaLife();
    renderer.shadowMap.needsUpdate = true;

    raycaster = new THREE.Raycaster();
    pointer = new THREE.Vector2();
    clock = new THREE.Clock();
    bindEvents();
    registerMoveTags();
    measureLabels();
    animate();
    if (loading) { loading.classList.add("hide"); setTimeout(() => loading.remove(), 700); }
  };

  /* ---------- 模型：加载 → 烘焙成带顶点色的单一几何体 ---------- */
  function loadModels(loading) {
    const loader = new GLTFLoader();
    const names = Object.keys(MODEL_SPEC);
    const pbrNames = Object.keys(PBR_SPEC);
    let done = 0;
    const total = names.length + pbrNames.length;
    const progress = () => {
      done++;
      if (loading) loading.querySelector(".loading-sub").textContent = `正在搬运 PBR 模型 ${done}/${total}`;
    };
    /* 冷启动/网络抖动时对单个 GLB 多试一次，避免一次瞬时 429/中断造成该模型整场缺失 */
    async function loadGLB(url, retries = 1) {
      let lastErr = null;
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          return await loader.loadAsync(url);
        } catch (err) {
          lastErr = err;
          if (attempt < retries) await new Promise(resolve => setTimeout(resolve, 650));
        }
      }
      throw lastErr;
    }
    const jobs = names.map(name => {
      const job = loadGLB(`./assets/models/${name}.glb`)
        .then(gltf => { models[name] = bakeModel(name, gltf.scene); })
        .catch(() => {})
        .finally(progress);
      modelJobs[name] = job;
      return job;
    });
    const pbrJobs = pbrNames.map(name =>
      loadGLB(`./assets/models/pbr/${name === "boulder" ? "boulder-cluster" : name}.glb`)
        .then(gltf => { pbrModels[name] = normalizePBR(name, gltf.scene); })
        .catch((e) => { console.warn("PBR model fallback", name, e?.message || e); })
        .finally(progress)
    );
    /* 超时也要放行：模型缺失时使用原低模，不阻塞场景（慢网下最多等 30 秒） */
    return Promise.race([Promise.all([...jobs, ...pbrJobs]), new Promise(resolve => setTimeout(resolve, 30000))]);
  }

  function normalizePBR(name, root) {
    root.updateMatrixWorld(true);
    const spec = PBR_SPEC[name];
    const parts = [];
    const box = new THREE.Box3();
    root.traverse(o => {
      if (!o.isMesh) return;
      let geo = o.geometry.clone();
      /* 必须先反量化/反交错，再应用 matrixWorld。
         归一化 Int16 顶点若先经过 applyMatrix4，变换后的世界坐标会被写回整数缓冲区并截断，
         树叶、树枝和花就会变成错乱的框架。 */
      for (const key of ["position", "normal", "uv"]) {
        const attr = geo.attributes[key];
        if (!attr) continue;
        const quantizedInt = !(attr.array instanceof Float32Array) && !(attr.array instanceof Float64Array);
        if (attr.isInterleavedBufferAttribute || quantizedInt) {
          const data = new Float32Array(attr.count * attr.itemSize);
          const getters = [attr.getX, attr.getY, attr.getZ, attr.getW];
          for (let v = 0; v < attr.count; v++) {
            for (let c = 0; c < attr.itemSize; c++) data[v * attr.itemSize + c] = getters[c].call(attr, v);
          }
          geo.setAttribute(key, new THREE.BufferAttribute(data, attr.itemSize));
        }
      }
      geo.applyMatrix4(o.matrixWorld);
      if (!geo.attributes.normal) geo.computeVertexNormals();
      geo.computeBoundingBox();
      box.union(geo.boundingBox);
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      parts.push({ geo, material: mats[0] || new THREE.MeshStandardMaterial({ color: 0xFFFFFF }) });
    });
    if (!parts.length) return null;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    /* 码放高度/长度按模型用途指定；不能拿斜放模型的世界 Z 包围盒当长度 */
    const axis = spec.h ? size.y : (spec.l || size.z);
    const scale = spec.h ? spec.h / Math.max(.001, size.y) : spec.s || 1;
    const anchorY = spec.y0 != null ? spec.y0 : box.min.y;
    /* 码头以主段节点原点为靠岸基准；其他模型以 X/Z 包围盒中心居中 */
    const anchorX = spec.x0 != null ? spec.x0 : center.x;
    const anchorZ = spec.z0 != null ? spec.z0 : center.z;
    const height = size.y * scale;
    const groups = new Map();
    parts.forEach(({ geo, material }) => {
      geo.translate(-anchorX, -anchorY, -anchorZ);
      geo.scale(scale, scale, scale);
      for (const key of Object.keys(geo.attributes)) {
        if (!["position", "normal", "uv"].includes(key)) geo.deleteAttribute(key);
      }
      /* glTF 常用 interleaved buffer，mergeGeometries 只接受普通 BufferAttribute */
      for (const key of ["position", "normal", "uv"]) {
        const attr = geo.attributes[key];
        if (attr && attr.isInterleavedBufferAttribute) {
          const data = new Float32Array(attr.count * attr.itemSize);
          /* 该版本 Three.js 的 InterleavedBufferAttribute 没有 getComponent(v,c)；
             getX/Y/Z/W 还会正确处理归一化的整数属性。 */
          const getters = [attr.getX, attr.getY, attr.getZ, attr.getW];
          for (let v = 0; v < attr.count; v++) {
            for (let c = 0; c < attr.itemSize; c++) {
              data[v * attr.itemSize + c] = getters[c].call(attr, v);
            }
          }
          geo.setAttribute(key, new THREE.BufferAttribute(data, attr.itemSize));
        }
      }
      if (!geo.attributes.uv) geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
      if (geo.index) geo = geo.toNonIndexed();
      const key = material.uuid;
      if (!groups.has(key)) groups.set(key, { material, geos: [] });
      groups.get(key).geos.push(geo);
    });
    const merged = [];
    groups.forEach(({ material, geos }) => {
      const geo = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
      if (!geo) return;
      geo.computeBoundingSphere();
      material.envMapIntensity = .42;
      material.metalness = 0;   // 来源模型常把金属度设为 1，但没有金属粗糙度贴图；否则整栋房子/植物会发暗
      material.roughness = Math.max(material.roughness ?? .7, /leaf|leafLight/.test(material.name) ? .78 : .68);
      if (/leaf|leaves/i.test(material.name || "")) {
        material.side = THREE.DoubleSide;
        /* 植物没有贴图，颜色在线性空间里偏暗；轻微提亮并降低对环境反射的依赖 */
        if (material.color) material.color.multiplyScalar(1.16);
      }
      if (spec.wind > 0) injectPBRWind(material, height, spec.wind);
      merged.push({ geo, material });
    });
    return { parts: merged, size: size.multiplyScalar(scale) };
  }

  function injectPBRWind(material, height, amplitude) {
    material.onBeforeCompile = shader => {
      shader.uniforms.uWind = windUniform;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nuniform float uWind;")
        .replace("#include <begin_vertex>", `#include <begin_vertex>
          float pbrH = clamp(position.y / ${height.toFixed(3)}, 0.0, 1.0);
          float pbrPhase = 0.0;
          vec4 pbrOrigin = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          #ifdef USE_INSTANCING
            pbrOrigin = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
            pbrPhase = (pbrOrigin.x * 1.7 + pbrOrigin.z * 2.3);
          #endif
          float pbrGust = .55 + .45 * sin(uWind * .6 + pbrOrigin.x * .08 + pbrOrigin.z * .06);
          float pbrOsc = sin(uWind * 2.0 + pbrPhase) * .55 + sin(uWind * 3.3 + pbrPhase * 1.9 + position.y * 2.0) * .25;
          transformed.x += pbrH * pbrH * ${amplitude.toFixed(3)} * .86 * (pbrGust + pbrOsc);
          transformed.z += pbrH * pbrH * ${amplitude.toFixed(3)} * .5 * (pbrGust + pbrOsc);`);
    };
    material.customProgramCacheKey = () => `pbr-wind-${height.toFixed(2)}-${amplitude}`;
  }

  /* 表面类型：0 通用/涂漆，1 木材，2 树皮，3 叶片，4 墙面，5 屋顶，6 织物，7 金属，8 玻璃，9 岩石，10 鱼鳞/皮肤，11 眼睛 */
  function surfaceType(name, matName) {
    const m = matName || "";
    if (/eyes/i.test(m)) return 11;
    if (/steel/i.test(m)) return 7;
    if (/sail|fabric|lightgreen/i.test(m)) return 6;
    if (/wood|brown|crate/i.test(m)) return /palm|tree/i.test(name) ? 2 : 1;
    if (/green|plant|grass|leaf/i.test(m)) return 3;
    if (/rock/i.test(m)) return 9;
    if (/white|wall/i.test(m)) return 4;
    if (/clownfish|yellowtang|bluetang|koi|goldfish|butterfly|moorish|royalgramma|top|bottom/i.test(m + name)) return 10;
    return 0;
  }

  function setSurface(g, type) {
    const n = g.attributes.position.count;
    g.setAttribute("aSurface", new THREE.BufferAttribute(new Float32Array(n).fill(type), 1));
    return g;
  }

  function surfaceFromColor(hex) {
    const h = String(hex).toLowerCase();
    if (["#8fd8ec", "#ffe9a8"].includes(h)) return 8;
    if (["#f2765a", "#3fa7b8", "#f2b84b", "#8e7cc3"].includes(h)) return 5;
    if (["#8a5a3c", "#b07a4e", "#9a623f", "#c98f58", "#d9a868", "#e6c08a", "#a9744a", "#e0bb88"].includes(h)) return 1;
    if (["#d9cdb8", "#b9c2c9", "#9fb3bc"].includes(h)) return h === "#d9cdb8" ? 9 : 7;
    return 4;
  }

  function bakeModel(name, root) {
    root.updateMatrixWorld(true);
    const spec = MODEL_SPEC[name];
    const lit = [], glow = [], ranges = {};
    let cursor = 0;
    root.traverse(o => {
      if (!o.isMesh) return;
      const matName = (o.material && o.material.name) || "";
      let g = o.geometry.clone();
      g.applyMatrix4(o.matrixWorld);   // 蒙皮模型的静止姿态与节点变换一致，可直接烘焙
      for (const key of Object.keys(g.attributes)) if (key !== "position" && key !== "normal") g.deleteAttribute(key);
      if (!g.attributes.normal) g.computeVertexNormals();
      if (g.index) g = g.toNonIndexed();
      const n = g.attributes.position.count;
      const c = new THREE.Color(colorFor(name, matName));
      const col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
      g.setAttribute("color", new THREE.BufferAttribute(col, 3));
      setSurface(g, surfaceType(name, matName));
      if (/fire/i.test(matName)) { glow.push(g); return; }
      (ranges[matName] = ranges[matName] || []).push([cursor, n]);
      cursor += n;
      lit.push(g);
    });
    if (!lit.length) return null;
    const geo = mergeGeometries(lit, false);
    const glowGeo = glow.length ? mergeGeometries(glow, false) : null;
    if (!geo) return null;

    if (spec.flat) { geo.rotateX(-Math.PI / 2); if (glowGeo) glowGeo.rotateX(-Math.PI / 2); }
    geo.computeBoundingBox();
    const box = geo.boundingBox.clone();
    if (glowGeo) { glowGeo.computeBoundingBox(); box.union(glowGeo.boundingBox); }
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const s = (spec.h || spec.l || spec.w) / (spec.h ? size.y : spec.l ? size.z : size.x);
    const anchorY = spec.y0 != null ? spec.y0 : spec.anchor === "center" ? center.y : box.min.y;
    for (const g of [geo, glowGeo]) {
      if (!g) continue;
      g.translate(-center.x, -anchorY, -center.z);
      g.scale(s, s, s);
      g.computeBoundingBox();
      g.computeBoundingSphere();
    }
    return { geo, glowGeo, ranges, size: size.multiplyScalar(s) };
  }

  /* 程序化地表贴图：不依赖外部图片，草粒、沙粒和岩层在近距离也有细节 */
  function makeSurfaceTexture(kind, size = 256) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d");
    const image = ctx.createImageData(size, size);
    const data = image.data;
    const seed = kind === "rock" ? 71 : kind === "sand" ? 37 : 19;
    let state = seed * 7919;
    const rnd = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296; };
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const fine = rnd() - .5;
        const patch = Math.sin(x * .075 + Math.sin(y * .031) * 2.2) * Math.cos(y * .063 + Math.sin(x * .027) * 1.7);
        const strata = kind === "rock"
          ? Math.sin(y * .23 + Math.sin(x * .045) * 2.4) * 15 + Math.sin(y * .71 + x * .018) * 5
          : 0;
        const base = kind === "rock" ? 205 : kind === "sand" ? 238 : 226;
        const n = fine * (kind === "rock" ? 22 : 15) + patch * (kind === "rock" ? 9 : 7) + strata;
        data[i] = Math.max(0, Math.min(255, base + n + (kind === "sand" ? 5 : 0)));
        data[i + 1] = Math.max(0, Math.min(255, base + n));
        data[i + 2] = Math.max(0, Math.min(255, base + n - (kind === "grass" ? 5 : 0)));
        data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    if (kind === "rock") {
      /* 岩面裂缝：少量不规则细线，而不是均匀噪点 */
      ctx.strokeStyle = "rgba(65,72,70,.20)";
      ctx.lineWidth = 1;
      for (let i = 0; i < 18; i++) {
        let x = rnd() * size, y = rnd() * size;
        ctx.beginPath(); ctx.moveTo(x, y);
        for (let k = 0; k < 4; k++) { x += (rnd() - .5) * 28; y += 5 + rnd() * 13; ctx.lineTo(x, y); }
        ctx.stroke();
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    return tex;
  }

  function makeRadialTexture(inner, outer) {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const ctx = c.getContext("2d");
    const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
    g.addColorStop(0, inner);
    g.addColorStop(.62, inner);
    g.addColorStop(1, outer);
    ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  function makeFoamTexture() {
    const c = document.createElement("canvas");
    c.width = 256; c.height = 64;
    const ctx = c.getContext("2d");
    ctx.clearRect(0, 0, 256, 64);
    ctx.filter = "blur(1.2px)";
    for (let i = 0; i < 90; i++) {
      const x = Math.random() * 256, y = 14 + Math.random() * 38;
      const rx = 3 + Math.random() * 15, ry = 1 + Math.random() * 3;
      ctx.fillStyle = `rgba(255,255,255,${.08 + Math.random() * .3})`;
      ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 1);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  function loadTex(file, srgb = true) {
    const tex = new THREE.TextureLoader().load(`./assets/textures/${file}`);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  function initMaterials() {
    const detailTex = {
      wood: loadTex("wood_planks_diff_1k.jpg"),
      bark: loadTex("bark_brown_01_diff_1k.jpg"),
      wall: loadTex("painted_plaster_wall_diff_1k.jpg"),
      roof: loadTex("clay_roof_tiles_diff_1k.jpg"),
    };
    Object.values(detailTex).forEach(t => { t.repeat.set(1.7, 1.7); });
    const groundTex = makeSurfaceTexture("grass");
    const sandTex = makeSurfaceTexture("sand");
    const rockTex = loadTex("aerial_rocks_02_diff_1k.jpg");
    const rockNormal = loadTex("aerial_rocks_02_nor_gl_1k.jpg", false);
    const rockRough = loadTex("aerial_rocks_02_rough_1k.jpg", false);
    terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: groundTex, roughness: .94, metalness: 0, envMapIntensity: .3 });
    terrainMat.normalMap = rockNormal;
    terrainMat.normalScale.set(.38, .38);
    terrainMat.onBeforeCompile = shader => {
      shader.uniforms.uSandMap = { value: sandTex };
      shader.uniforms.uRockMap = { value: rockTex };
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float aBeach; varying float vBeach; varying vec3 vTerrainWorld; varying vec3 vTerrainNormal;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvBeach = aBeach;")
        .replace("#include <worldpos_vertex>", `#include <worldpos_vertex>
          vTerrainWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
          vTerrainNormal = normalize( mat3( modelMatrix ) * objectNormal );`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform sampler2D uSandMap; uniform sampler2D uRockMap; varying float vBeach; varying vec3 vTerrainWorld; varying vec3 vTerrainNormal;")
        .replace("#include <map_fragment>", `#ifdef USE_MAP
          vec4 grassSample = texture2D( map, vMapUv );
          vec4 sandSample = texture2D( uSandMap, vMapUv * 1.65 );
          vec3 rockSample = texture2D( uRockMap, vMapUv * .7 ).rgb;
          rockSample = pow( rockSample, vec3( .82 ) );
          float slopeRock = smoothstep( .22, .62, 1.0 - clamp( vTerrainNormal.y, 0.0, 1.0 ) );
          float rockWeight = max( slopeRock * .9, ( 1.0 - smoothstep( .35, .75, vTerrainNormal.y ) ) * .35 );
          vec3 groundTint = mix( grassSample.rgb, sandSample.rgb, smoothstep( .15, .8, vBeach ) );
          groundTint = mix( groundTint, rockSample * vec3( .64, .72, .78 ), rockWeight );
          diffuseColor.rgb *= groundTint;
        #endif`);
    };
    cliffMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: rockTex, normalMap: rockNormal, roughnessMap: rockRough, roughness: .98, metalness: 0, flatShading: true, side: THREE.DoubleSide, envMapIntensity: .22 });
    cliffMat.normalScale.set(.72, .72);
    foamTexture = makeFoamTexture();
    shallowMat = new THREE.MeshBasicMaterial({
      map: makeRadialTexture("rgba(104,220,190,.42)", "rgba(104,220,190,0)"),
      color: 0x9BE4CD, transparent: true, opacity: .5, depthWrite: false,
    });
    modelMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .76, metalness: .015, envMapIntensity: .38 });
    /* 风：植被和旗面按顶点权重摆动。aWind.x 是摆幅（世界单位，越高越大），aWind.y 是相位；
       没有这个属性的网格（小船、浮标等）取默认值 0，不会动 */
    modelMat.onBeforeCompile = shader => {
      shader.uniforms.uWind = windUniform;
      shader.uniforms.uWoodTex = { value: detailTex.wood };
      shader.uniforms.uBarkTex = { value: detailTex.bark };
      shader.uniforms.uWallTex = { value: detailTex.wall };
      shader.uniforms.uRoofTex = { value: detailTex.roof };
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>
          attribute vec2 aWind;
          attribute float aSurface;
          uniform float uWind;
          varying vec3 vFineSurface;
          varying vec3 vModelPos;
          varying vec3 vModelNormal;
          varying float vSurface;`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>
          vModelPos = position;
          vModelNormal = objectNormal;
          vSurface = aSurface;
          vFineSurface = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
          if (aWind.x > 0.0) {
            vec3 wpos = (modelMatrix * vec4(position, 1.0)).xyz;
            float gust = 0.55 + 0.45 * sin(uWind * 0.6 + wpos.x * 0.08 + wpos.z * 0.06);   // 阵风一阵一阵地吹
            float osc = sin(uWind * 2.0 + aWind.y) * 0.55 + sin(uWind * 3.3 + aWind.y * 1.9 + position.y * 1.5) * 0.25;
            transformed.x += aWind.x * 0.86 * (gust + osc);
            transformed.z += aWind.x * 0.5 * (gust + osc);
          }`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>
          varying vec3 vFineSurface;
          varying vec3 vModelPos;
          varying vec3 vModelNormal;
          varying float vSurface;
          uniform sampler2D uWoodTex;
          uniform sampler2D uBarkTex;
          uniform sampler2D uWallTex;
          uniform sampler2D uRoofTex;
          float hash31(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
          float noise3(vec3 p) {
            vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x), mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
                       mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x), mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y), f.z);
          }
          float surfacePattern(float s, vec3 p, vec3 n) {
            vec3 q = p * (abs(n.y) > .65 ? vec3(2.0, 5.0, 2.0) : vec3(5.0, 1.3, 5.0));
            float wood = sin((q.y * 8.0 + noise3(q * 1.7) * 3.2) * 3.14159) * .5 + .5;
            float bark = sin(q.y * 23.0 + noise3(q * 4.0) * 8.0) * .5 + .5;
            float leaf = sin(q.x * 18.0) * sin(q.z * 18.0) * .5 + .5;
            float plaster = noise3(q * 10.0);
            float roof = sin((q.x + q.z) * 19.0) * .5 + .5;
            float cloth = (sin(q.x * 42.0) * sin(q.y * 42.0)) * .5 + .5;
            float metal = noise3(q * 22.0);
            float scale = sin(q.x * 24.0) * sin(q.y * 24.0) * .5 + .5;
            if (s < .5) return plaster;
            if (s < 1.5) return wood * .65 + plaster * .2;
            if (s < 2.5) return bark;
            if (s < 3.5) return leaf * .35 + plaster * .3;
            if (s < 4.5) return plaster;
            if (s < 5.5) return roof;
            if (s < 6.5) return cloth;
            if (s < 7.5) return metal;
            if (s < 8.5) return plaster;
            if (s < 9.5) return bark * .55 + plaster * .45;
            return scale * .2 + plaster * .15;
          }`)
        .replace("#include <color_fragment>", `#include <color_fragment>
          float surf = floor(vSurface + .5);
          float pat = surfacePattern(surf, vModelPos, normalize(vModelNormal));
          float grain = hash31(floor(vFineSurface * 55.0));
          float variation = mix(.94 + grain * .09, .88 + pat * .22, step(.5, surf));
          if (surf > 2.5 && surf < 3.5) variation = .88 + pat * .2 + grain * .05;
          if (surf > 5.5 && surf < 6.5) variation = .94 + pat * .08;
          vec2 duv = vFineSurface.xz * .22 + vModelPos.xy * .08;
          float woodTex = texture2D( uWoodTex, duv ).r;
          float barkTex = texture2D( uBarkTex, duv * 1.35 ).r;
          float wallTex = texture2D( uWallTex, duv * .8 ).r;
          float roofTex = texture2D( uRoofTex, duv * 1.1 ).r;
          if (surf > .5 && surf < 1.5) variation *= .76 + woodTex * .46;
          if (surf > 1.5 && surf < 2.5) variation *= .7 + barkTex * .58;
          if (surf > 3.5 && surf < 4.5) variation *= .86 + wallTex * .28;
          if (surf > 4.5 && surf < 5.5) variation *= .68 + roofTex * .58;
          if (surf > 2.5 && surf < 3.5) {
            float veins = abs(sin((vModelPos.x + vModelPos.z) * 24.0 + noise3(vModelPos * 5.0) * 2.0));
            variation *= .91 + (1.0 - veins) * .13;
          }
          diffuseColor.rgb *= variation;
          if (surf > 7.5 && surf < 8.5) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.63, .86, .94), .28);`)
        .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
          float surfR = floor(vSurface + .5);
          float patR = surfacePattern(surfR, vModelPos, normalize(vModelNormal));
          float roughBase = roughnessFactor;
          if (surfR < .5) roughBase = .76;
          else if (surfR < 1.5) roughBase = .72;
          else if (surfR < 2.5) roughBase = .93;
          else if (surfR < 3.5) roughBase = .82;
          else if (surfR < 4.5) roughBase = .91;
          else if (surfR < 5.5) roughBase = .68;
          else if (surfR < 6.5) roughBase = .96;
          else if (surfR < 7.5) roughBase = .34;
          else if (surfR < 8.5) roughBase = .16;
          else if (surfR < 9.5) roughBase = .95;
          else roughBase = .38;
          roughnessFactor = clamp(roughBase + (patR - .5) * .12, .08, 1.0);`)
        .replace("#include <metalnessmap_fragment>", `#include <metalnessmap_fragment>
          if (vSurface > 6.5 && vSurface < 7.5) metalnessFactor = .72;
          if (vSurface > 7.5 && vSurface < 8.5) metalnessFactor = .08;`)
        .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
          float ns = floor(vSurface + .5);
          float heightWood = texture2D( uWoodTex, vFineSurface.xz * .22 + vModelPos.xy * .08 ).r;
          float heightBark = texture2D( uBarkTex, vFineSurface.xz * .3 + vModelPos.xy * .1 ).r;
          float heightRoof = texture2D( uRoofTex, vFineSurface.xz * .25 + vModelPos.xy * .1 ).r;
          float h = ns < 1.5 ? heightWood : ns < 2.5 ? heightBark : ns > 4.5 && ns < 5.5 ? heightRoof : 0.0;
          float strength = ns < 1.5 ? .22 : ns < 2.5 ? .38 : .28;
          if (h > 0.0) {
            vec2 hd = vec2(dFdx(h), dFdy(h));
            normal = normalize(normal + vec3(hd.x, hd.y, 0.0) * strength * 18.0);
          }`);
    };
    glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    fishMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .42, metalness: .02, envMapIntensity: .48, transparent: true, opacity: .84 });
    cloudMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .96, metalness: 0, envMapIntensity: .25, emissive: 0xFFFFFF, emissiveIntensity: .16, transparent: true, opacity: .88, depthWrite: false });
    proxyMat = new THREE.MeshBasicMaterial({ visible: false });
  }

  /* ---------- 程序化几何体：统一成「非索引 + 顶点色」，便于与模型合并 ---------- */
  function tint(geo, hex, flat = true) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    for (const key of Object.keys(g.attributes)) if (key !== "position" && key !== "normal") g.deleteAttribute(key);
    if (flat || !g.attributes.normal) g.computeVertexNormals();
    const n = g.attributes.position.count;
    const c = new THREE.Color(hex);
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    setSurface(g, surfaceFromColor(hex));
    return g;
  }
  const box = (w, h, d, hex) => tint(new THREE.BoxGeometry(w, h, d), hex);
  const cyl = (rt, rb, h, seg, hex) => tint(new THREE.CylinderGeometry(rt, rb, h, seg), hex);
  const cone = (r, h, seg, hex) => tint(new THREE.ConeGeometry(r, h, seg), hex);
  const ball = (r, hex, ws = 10, hs = 8) => tint(new THREE.SphereGeometry(r, ws, hs), hex, false);
  const torus = (r, tube, hex) => tint(new THREE.TorusGeometry(r, tube, 5, 18), hex);

  /* 人字屋顶：三棱柱 */
  function prism(w, h, d, hex) {
    const hw = w / 2, hd = d / 2;
    const v = [
      -hw, 0, hd, hw, 0, hd, 0, h, hd,
      hw, 0, -hd, -hw, 0, -hd, 0, h, -hd,
      -hw, 0, -hd, -hw, 0, hd, 0, h, hd, -hw, 0, -hd, 0, h, hd, 0, h, -hd,
      hw, 0, hd, hw, 0, -hd, 0, h, -hd, hw, 0, hd, 0, h, -hd, 0, h, hd,
      -hw, 0, hd, -hw, 0, -hd, hw, 0, -hd, -hw, 0, hd, hw, 0, -hd, hw, 0, hd,
    ];
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
    g.computeVertexNormals();
    return tint(g, hex, false);
  }

  /* 遮阳伞伞面：八瓣红白相间 */
  function canopy(r, h) {
    const g = new THREE.ConeGeometry(r, h, 8).toNonIndexed();
    const pos = g.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const a = new THREE.Color("#FF6B5E"), b = new THREE.Color("#FFFDF5");
    for (let i = 0; i < pos.count; i += 3) {
      const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
      const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
      const seg = Math.floor(((Math.atan2(cz, cx) + Math.PI) / (Math.PI * 2)) * 8) % 8;
      const c = seg % 2 ? a : b;
      for (let k = 0; k < 3; k++) { col[(i + k) * 3] = c.r; col[(i + k) * 3 + 1] = c.g; col[(i + k) * 3 + 2] = c.b; }
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    for (const key of Object.keys(g.attributes)) if (!["position", "normal", "color"].includes(key)) g.deleteAttribute(key);
    return g;
  }

  /* ---------- 批次：把一座岛上的全部静态道具合并成 1 个受光网格 + 1 个发光网格 ---------- */
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();

  /* 会随风摆动的模型：顶端最大摆幅（世界单位）。其余模型权重为 0 */
  const SWAY = {
    palm1: .26, palm2: .26, palm3: .26, palm4: .26, tree1: .18, tree2: .18,
    bush: .05, bush2: .05, bushberry: .05, plant: .04, plant3: .05,
    grass: .06, grassshort: .045, flowers: .05,
  };
  /* 合并几何体要求属性一致：不受风的几何体补一份全 0 的 aWind */
  function zeroWind(g) {
    if (!g.attributes.aWind) g.setAttribute("aWind", new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (!g.attributes.aSurface) setSurface(g, 0);
    return g;
  }
  function addWind(g, name, m, x, z) {
    const pos = g.attributes.position, n = pos.count;
    const w = new Float32Array(n * 2);
    const phase = (x * 1.7 + z * 2.3) % 6.283;   // 相位随位置变：相邻的树不会整齐划一地摆
    if (SWAY[name]) {
      /* 权重随高度平方增长：根部不动，越高摆得越大（树干弯、树冠跟着走） */
      const h = m.size.y || 1;
      for (let i = 0; i < n; i++) {
        const k = Math.min(1, Math.max(0, pos.getY(i) / h));
        w[i * 2] = k * k * SWAY[name];
        w[i * 2 + 1] = phase;
      }
    } else if (name === "flag") {
      /* 只有旗面飘：旗杆不动；离旗杆越远飘得越大，相位沿旗面变化，飘出波浪 */
      for (const [start, count] of m.ranges.LightRed || []) {
        for (let i = start; i < start + count; i++) {
          const d = Math.hypot(pos.getX(i), pos.getZ(i));
          w[i * 2] = .07 * Math.min(1, d / .22);
          w[i * 2 + 1] = phase + d * 9;
        }
      }
    }
    g.setAttribute("aWind", new THREE.BufferAttribute(w, 2));
  }

  function buildPBRInstances(group, instances, castShadow) {
    const byModel = new Map();
    instances.forEach(inst => {
      if (!byModel.has(inst.name)) byModel.set(inst.name, []);
      byModel.get(inst.name).push(inst);
    });
    byModel.forEach((list, name) => {
      const model = pbrModels[name];
      if (!model) return;
      model.parts.forEach(part => {
        const mesh = new THREE.InstancedMesh(part.geo, part.material, list.length);
        mesh.name = `pbr:${name}:${part.material.name || "mesh"}`;
        list.forEach((inst, i) => {
          mesh.setMatrixAt(i, inst.matrix);
          mesh.setColorAt(i, inst.color || new THREE.Color(0xFFFFFF));
        });
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        mesh.castShadow = castShadow;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;   // 实例分布在整座岛，统一由岛屿距离控制渲染
        group.add(mesh);
      });
    });
  }

  function makeBatch() {
    const lit = [], glow = [], pbr = [];
    return {
      /* 放置模型：scale 为额外缩放，tintMap 可按材质名改色（如旗帜用模块色） */
      add(name, x, y, z, rotY = 0, scale = 1, rx = 0, rz = 0, tintMap = null) {
        if (pbrModels[name]) {
          _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, rotY, rz, "YXZ")), _s.setScalar(scale));
          pbr.push({ name, matrix: _m.clone() });
          return;
        }
        const m = models[name];
        if (!m) return;
        _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, rotY, rz, "YXZ")), _s.setScalar(scale));
        const g = m.geo.clone();
        if (tintMap) {
          const arr = g.attributes.color.array;
          for (const [matName, hex] of Object.entries(tintMap)) {
            const c = new THREE.Color(hex);
            for (const [start, count] of m.ranges[matName] || []) {
              for (let i = start * 3; i < (start + count) * 3; i += 3) { arr[i] = c.r; arr[i + 1] = c.g; arr[i + 2] = c.b; }
            }
          }
        }
        addWind(g, name, m, x, z);
        g.applyMatrix4(_m);
        lit.push(g);
        if (m.glowGeo) { const gg = m.glowGeo.clone(); gg.applyMatrix4(_m); glow.push(gg); }
      },
      /* 精细 PBR 模型：同岛、同模型、同材质合并为 InstancedMesh */
      pbr(name, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx, color = null) {
        if (!pbrModels[name]) return false;
        _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz, "YXZ")), _s.set(sx, sy, sz));
        pbr.push({ name, matrix: _m.clone(), color: color ? new THREE.Color(color) : null });
        return true;
      },
      get hasPBR() { return Object.keys(pbrModels).length > 0; },
      /* 放置程序化几何体（已带顶点色） */
      geo(g, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx, toGlow = false) {
        _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz, "YXZ")), _s.set(sx, sy, sz));
        const c = g.clone();
        c.applyMatrix4(_m);
        (toGlow ? glow : lit).push(toGlow ? c : zeroWind(c));   // 发光网格不带 aWind，否则合并时属性不一致
      },
      build(castShadow) {
        const group = new THREE.Group();
        const litGeo = lit.length ? mergeGeometries(lit, false) : null;
        const glowGeo = glow.length ? mergeGeometries(glow, false) : null;
        if (litGeo) {
          litGeo.computeBoundingSphere();
          const mesh = new THREE.Mesh(litGeo, modelMat);
          mesh.castShadow = castShadow; mesh.receiveShadow = true;
          group.add(mesh);
        }
        if (glowGeo) { glowGeo.computeBoundingSphere(); group.add(new THREE.Mesh(glowGeo, glowMat)); }
        if (pbr.length) buildPBRInstances(group, pbr, castShadow);
        return group;
      },
    };
  }

  /* 局部坐标 → 岛内坐标（绕 Y 旋转 rotY，整体缩放 s） */
  function placer(b, x, y, z, rotY, s) {
    const cos = Math.cos(rotY), sin = Math.sin(rotY);
    return (g, lx, ly, lz, rx = 0, ry = 0, rz = 0, toGlow = false) =>
      b.geo(g, x + (lx * cos + lz * sin) * s, y + ly * s, z + (-lx * sin + lz * cos) * s, rx, ry + rotY, rz, s, s, s, toGlow);
  }

  function spawnModel(name, material = modelMat) {
    const m = models[name];
    const g = new THREE.Group();
    if (!m) return g;
    g.add(new THREE.Mesh(m.geo, material));
    if (m.glowGeo) g.add(new THREE.Mesh(m.glowGeo, glowMat));
    return g;
  }

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function makeBackdropTexture() {
    const canvas = document.createElement("canvas");
    canvas.width = 4; canvas.height = 256;
    const ctx = canvas.getContext("2d");
    const gradient = ctx.createLinearGradient(0, 0, 0, 256);
    gradient.addColorStop(0, "#9FD8EF");
    gradient.addColorStop(.5, "#CDEDF3");
    gradient.addColorStop(1, "#FFF8E8");
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, 4, 256);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  function setupAtmosphere() {
    sky = new Sky();
    sky.scale.setScalar(10000);
    scene.add(sky);
    sky.material.uniforms.turbidity.value = 3.4;
    sky.material.uniforms.rayleigh.value = 1.75;
    sky.material.uniforms.mieCoefficient.value = 0.0055;
    sky.material.uniforms.mieDirectionalG.value = 0.78;

    const phi = THREE.MathUtils.degToRad(90 - 31);
    const theta = THREE.MathUtils.degToRad(132);
    sunVector.setFromSphericalCoords(1, phi, theta);
    sky.material.uniforms.sunPosition.value.copy(sunVector);
    setupSunGlow();

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.add(sky);
    const environment = pmrem.fromScene(envScene);
    scene.environment = environment.texture;
    scene.add(sky);
    pmrem.dispose();
    sky.visible = false;
    scene.background = makeBackdropTexture();

    /* 三点布光：暖色阳光塑造体积，冷色天空补光保留暗部细节，背后轮廓光分开岛与海 */
    scene.add(new THREE.HemisphereLight(0xE4F2FF, 0x7C8C68, .34));
    sunLight = new THREE.DirectionalLight(0xFFDFAE, 3.55);
    sunLight.position.copy(sunVector).multiplyScalar(80);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(isCoarse ? 1024 : 2048, isCoarse ? 1024 : 2048);
    sunLight.shadow.camera.left = -42;
    sunLight.shadow.camera.right = 42;
    sunLight.shadow.camera.top = 42;
    sunLight.shadow.camera.bottom = -42;
    sunLight.shadow.camera.near = 1;
    sunLight.shadow.camera.far = 180;
    sunLight.shadow.bias = -0.00025;
    sunLight.shadow.normalBias = .028;
    sunLight.target.position.set(0, 0, 0);
    scene.add(sunLight, sunLight.target);

    const fill = new THREE.DirectionalLight(0xA9D8FF, .52);
    fill.position.set(-35, 28, -24);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xD5F5FF, .46);
    rim.position.set(28, 22, 38);
    scene.add(rim);
  }

  function setupSunGlow() {
    const tex = makeRadialTexture("rgba(255,241,205,1)", "rgba(255,214,150,0)");
    const mat = new THREE.SpriteMaterial({ map: tex, color: 0xFFE1A8, transparent: true, opacity: .42, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const sun = new THREE.Sprite(mat);
    sun.scale.set(115, 115, 1);
    sun.position.copy(sunVector).multiplyScalar(420);
    scene.add(sun);
  }

  /* ---------- 官方开源 Water：反射、折射感与法线波纹；再叠加一层真正起伏的缓浪 ---------- */
  /* 与 waterHeight() 完全相同的波函数：海面顶点按它升降，船只和浮标也按它起伏 */
  const WAVE_GLSL = `
    uniform float uWave;
    float waveH( vec2 p, float t ) {
      return sin( p.x * 0.22 + p.y * 0.09 + t * 1.12 ) * 0.2
           + sin( p.y * 0.31 - p.x * 0.07 - t * 0.86 ) * 0.13
           + sin( ( p.x + p.y ) * 0.13 + t * 0.62 ) * 0.1;
    }`;
  function buildWater() {
    const normals = new THREE.TextureLoader().load("./assets/waternormals.jpg", texture => {
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    });
    /* 海面要细分出顶点才起伏得起来（原来是一整块平面，只有法线贴图的细碎波纹） */
    const seg = isCoarse ? 72 : 128;
    water = new Water(new THREE.PlaneGeometry(260, 260, seg, seg), {
      textureWidth: isCoarse ? 512 : 768,
      textureHeight: isCoarse ? 512 : 768,
      waterNormals: normals,
      sunDirection: sunVector.clone().normalize(),
      sunColor: 0xFFF0D2,
      waterColor: 0x006B86,
      distortionScale: 2.35,
      alpha: 0.955,
      fog: true,
    });
    water.rotation.x = -Math.PI / 2;
    water.material.transparent = true;
    water.material.depthWrite = false;
    water.receiveShadow = true;
    water.material.uniforms.size.value = 4.2;
    water.material.uniforms.uWave = waveUniform;
    water.material.uniforms.uShores = shoreUniform;
    water.material.vertexShader = water.material.vertexShader
      .replace("void main() {", WAVE_GLSL + `
        void main() {
          vec4 wpos = modelMatrix * vec4( position, 1.0 );
          wpos.y += waveH( wpos.xz, uWave );`)
      .replace("mirrorCoord = modelMatrix * vec4( position, 1.0 );", "mirrorCoord = wpos;")
      .replace("vec4 mvPosition =  modelViewMatrix * vec4( position, 1.0 );", "vec4 mvPosition = viewMatrix * wpos;");
    water.material.fragmentShader = water.material.fragmentShader
      .replace("uniform vec3 waterColor;", `uniform vec3 waterColor;
        uniform vec4 uShores[20];`)
      .replace("void main() {", WAVE_GLSL + "\nvoid main() {")
      .replace("vec3 scatter = max( 0.0, dot( surfaceNormal, eyeDirection ) ) * waterColor;", `
        float lagoon = 0.0;
        for ( int si = 0; si < 20; si ++ ) {
          vec4 shore = uShores[ si ];
          if ( shore.w < 0.5 ) continue;
          float sd = length( worldPosition.xz - shore.xy );
          lagoon = max( lagoon, 1.0 - smoothstep( shore.z * 1.02, shore.z * 1.72, sd ) );
        }
        vec3 tint = mix( waterColor, vec3( 0.08, 0.55, 0.50 ), lagoon * 0.82 );
        float facing = max( 0.0, dot( surfaceNormal, eyeDirection ) );
        vec3 scatter = tint * ( 0.48 + 0.62 * facing ) * ( 0.9 + 0.3 * wh );`)
      .replace("vec3 surfaceNormal = normalize( noise.xzy * vec3( 1.5, 1.0, 1.5 ) );", `
        float wh = waveH( worldPosition.xz, uWave );
        float we = 0.6;
        vec2 wslope = vec2( waveH( worldPosition.xz + vec2( we, 0.0 ), uWave ) - wh, waveH( worldPosition.xz + vec2( 0.0, we ), uWave ) - wh ) / we;
        vec3 surfaceNormal = normalize( noise.xzy * vec3( 1.5, 1.0, 1.5 ) + vec3( -wslope.x, 0.0, -wslope.y ) * 3.0 );`)
      .replace("float rf0 = 0.3;", "float rf0 = 0.16;")
      .replace("vec3 albedo = mix( ( sunColor * diffuseLight * 0.3 + scatter ) * getShadowMask(), ( vec3( 0.1 ) + reflectionSample * 0.9 + reflectionSample * specularLight ), reflectance);",
        `vec3 reflectedSea = reflectionSample * vec3( 0.64, 0.82, 0.88 );
        vec3 albedo = mix( ( sunColor * diffuseLight * 0.14 + scatter ) * getShadowMask(), ( vec3( 0.02 ) + reflectedSea * 0.78 + reflectionSample * specularLight ), reflectance);`)
      .replace("vec3 outgoingLight = albedo;", "vec3 outgoingLight = albedo + vec3( 0.035, 0.045, 0.045 ) * smoothstep( 0.2, 0.42, wh );")
      .replace("gl_FragColor = vec4( outgoingLight, alpha );", "gl_FragColor = vec4( outgoingLight, mix( alpha, 0.80, lagoon ) );");
    scene.add(water);
  }

  function buildSeabed() {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext("2d");
    const image = ctx.createImageData(128, 128);
    for (let i = 0; i < image.data.length; i += 4) {
      const n = Math.random() * 22;
      image.data[i] = 128 + n;
      image.data[i + 1] = 186 + n;
      image.data[i + 2] = 158 + n * 0.7;
      image.data[i + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(18, 18);
    texture.colorSpace = THREE.SRGBColorSpace;
    seabedMat = new THREE.MeshStandardMaterial({ color: 0x6AB6A6, map: texture, roughness: 1, metalness: 0 });
    seabedMat.onBeforeCompile = shader => {
      shader.uniforms.uCaustic = causticUniform;
      shader.uniforms.uShores = shoreUniform;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vCausticPos;")
        .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvCausticPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>
          uniform float uCaustic; uniform vec4 uShores[20]; varying vec3 vCausticPos;
          float causticLayer(vec2 p, float t) {
            vec2 q = p * 0.34;
            float a = sin(q.x * 3.1 + t * .8 + sin(q.y * 2.3 - t * .45));
            float b = sin(q.y * 3.7 - t * .65 + sin(q.x * 2.7 + t * .38));
            return pow(max(0.0, 1.0 - abs(a + b) * .72), 5.0);
          }`)
        .replace("#include <color_fragment>", `#include <color_fragment>
          float ca = causticLayer(vCausticPos.xz, uCaustic) + causticLayer(vCausticPos.xz * 1.7 + 4.2, -uCaustic * .7) * .45;
          float causticNear = 0.0;
          for ( int ci = 0; ci < 20; ci ++ ) {
            vec4 cs = uShores[ ci ];
            if ( cs.w < 0.5 ) continue;
            float cd = length( vCausticPos.xz - cs.xy );
            causticNear = max( causticNear, 1.0 - smoothstep( cs.z * 1.05, cs.z * 2.1, cd ) );
          }
          diffuseColor.rgb += vec3(.36, .62, .50) * ca * causticNear * .42;`);
    };
    const bed = new THREE.Mesh(new THREE.PlaneGeometry(190, 190), seabedMat);
    bed.rotation.x = -Math.PI / 2;
    bed.position.y = -2.6;
    bed.receiveShadow = true;
    scene.add(bed);
  }

  /* 缓浪高度：与着色器里的 waveH() 保持一致（最大约 ±0.43） */
  function waterHeight(x, z, t) {
    return Math.sin(x * .22 + z * .09 + t * 1.12) * .2 + Math.sin(z * .31 - x * .07 - t * .86) * .13 + Math.sin((x + z) * .13 + t * .62) * .1;
  }

  /* ---------- 群岛与建筑 ---------- */
  function buildIslands(list) {
    const labelLayer = document.getElementById("labelLayer");
    list.forEach((cfg, i) => {
      const isAI = i === 0 && cfg.id === "ai-models";
      const isMain = i >= 1 && i <= MAIN_LAYOUT.length;
      const p = isAI ? AI_LAYOUT : isMain ? MAIN_LAYOUT[i - 1] : TOPIC_LAYOUT[i - MAIN_LAYOUT.length - 1];
      if (!p) return;
      const group = makeIsland({ ...cfg, ...p, main: isAI || isMain, ai: isAI, islet: !isAI && !isMain, seed: i + 2 });
      scene.add(group);
      colliders.push({ x: p.x, z: p.z, r: p.r * 1.16 + .7 });   // 岸线 + 岸边礁石
      reefs.push({ x: p.x, z: p.z, r: p.r * 1.16 + .7 });
      shoreUniform.value[i].set(p.x, p.z, p.r * 1.12, 1);

      /* 不可见的拾取代理：点按小岛时比逐个三角形求交更宽容；AI 岛同时覆盖高处的核心 */
      const proxyH = isAI ? 9.5 : 3.6;
      const proxy = new THREE.Mesh(new THREE.CylinderGeometry(p.r * 1.06, p.r * 1.06, proxyH, 24), proxyMat);
      proxy.position.set(p.x, proxyH / 2 - .4, p.z);
      proxy.userData.moduleId = cfg.id;
      scene.add(proxy);
      pickProxies.push(proxy);

      const labelEl = document.createElement("button");
      labelEl.type = "button";
      labelEl.className = isAI ? "island-label ai-focus" : isMain ? "island-label" : "island-label small";
      labelEl.style.setProperty("--m", cfg.color);
      labelEl.innerHTML = isAI
        ? `<span class="ai-mark"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="5" width="14" height="14" rx="3"/><path d="M9 9h6v6H9zM9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/></svg></span><span class="nm">${cfg.name}</span><span class="ct">${cfg.count} 条</span><span class="ai-badge">核心</span>`
        : `<span class="dot"></span><span class="nm">${cfg.name}</span><span class="ct">${cfg.count} 条</span>`;
      labelEl.addEventListener("click", (e) => { e.stopPropagation(); selectIsland(cfg.id); });
      labelLayer.appendChild(labelEl);
      islands.push({ group, cfg, labelEl, hoverT: 1, phase: i, ai: isAI, probe: null });
    });

    SATELLITES.forEach((p, i) => {
      const g = makeIsland({ x: p[0], z: p[1], r: p[2], main: false, seed: i + 21, color: "#8FCBB0" });
      scene.add(g);
      colliders.push({ x: p[0], z: p[1], r: p[2] * 1.16 + .7 });
      reefs.push({ x: p[0], z: p[1], r: p[2] * 1.16 + .7 });
      shoreUniform.value[15 + i].set(p[0], p[1], p[2] * 1.12, 1);
    });

    BUOYS.forEach(([x, z]) => addBuoy(x, z));
    addFloater("raft", RAFT[0], RAFT[1], .6, -.1);

    islands.forEach(it => {
      it.probe = makeProbeCard(it.cfg);
      it.probeEl = it.probe.el;
      it.glow = makeGlowRing(it.group.userData.islandR || 4);
      it.group.add(it.glow);
    });
  }

  /* 靠近小岛时浮出的「水蓝色」信息卡 */
  function makeProbeCard(cfg) {
    const el = document.createElement("div");
    el.className = "probe-card";
    el.style.setProperty("--m", cfg.color);
    el.innerHTML = `
      <div class="probe-head">
        <span class="probe-dot"></span>
        <span class="probe-name">${escapeHtml(cfg.name)}</span>
        <span class="probe-count">${cfg.count} 条</span>
      </div>
      <div class="probe-list"></div>
      <div class="probe-foot">靠近时自动浮现 · 点击进入</div>`;
    el.addEventListener("click", (e) => { e.stopPropagation(); selectIsland(cfg.id); });
    document.getElementById("probeLayer").appendChild(el);
    return { el };
  }

  function makeGlowRing(r) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(r * 1.16, r * 1.34, 64),
      new THREE.MeshBasicMaterial({ color: 0x4FE3F5, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = .22;
    ring.renderOrder = 4;
    return ring;
  }

  function shoreRadius(cfg, angle) {
    return cfg.r * (1 + Math.sin(angle * 3 + cfg.seed) * .075 + Math.cos(angle * 5 - cfg.seed) * .045 + Math.sin(angle * 8) * .018);
  }

  function terrainHeight(cfg, x, z) {
    const angle = Math.atan2(z, x);
    const r = Math.min(1, Math.hypot(x, z) / shoreRadius(cfg, angle));
    if (cfg.ai) {
      /* 中央火山：宽大的岛基 + 锥形山体 + 环形山口。
         山口中央略低，能量核心悬浮在凹陷上方；外圈仍保留一圈绿地和沙滩。 */
      const t = THREE.MathUtils.clamp((.82 - r) / .62, 0, 1);
      const cone = 3.7 * Math.pow(t, 1.22);
      const rim = 1.25 * Math.exp(-Math.pow((r - .245) / .072, 2));
      const crater = -1.35 * Math.exp(-Math.pow(r / .155, 2));
      const rough = (Math.sin(x * 1.35 + cfg.seed) * Math.cos(z * 1.18 - cfg.seed) * .26
        + Math.sin((x - z) * 2.1) * .075) * THREE.MathUtils.smoothstep(r, .18, .5);
      const gullies = -Math.pow(Math.abs(Math.sin(angle * 7 + r * 4.2 + cfg.seed)), 9)
        * .24 * THREE.MathUtils.smoothstep(r, .24, .42) * (1 - THREE.MathUtils.smoothstep(r, .68, .84));
      return .52 + (1 - r) * .34 + cone + rim + crater + rough + gullies - THREE.MathUtils.smoothstep(r, .79, 1) * .58;
    }
    const detail = (Math.sin(x * .72 + cfg.seed) * Math.cos(z * .62 - cfg.seed) * .2 + Math.sin((x + z) * 1.17) * .055) * (1 - r);
    const cliffBoost = cfg.style === "cliffs" ? (1 - r) * .42 : 0;
    return .58 + (1 - r) * .52 + detail + cliffBoost - THREE.MathUtils.smoothstep(r, .7, 1) * .5;
  }

  function makeTerrainGeometry(cfg) {
    const seg = cfg.ai ? (isCoarse ? 80 : 128) : cfg.main ? (isCoarse ? 48 : 72) : (isCoarse ? 24 : 36);
    const rings = cfg.ai ? (isCoarse ? 22 : 32) : cfg.main ? (isCoarse ? 13 : 19) : (isCoarse ? 6 : 9);
    const positions = [], colors = [], uvs = [], beaches = [], indices = [];
    const sand = new THREE.Color(0xF3DFAA);
    const grass = new THREE.Color(cfg.style === "cliffs" ? 0x7FA862 : 0x7CC468);
    const rock = new THREE.Color(0xB6B49B);
    for (let r = 0; r <= rings; r++) {
      const f = r / rings;
      for (let j = 0; j < seg; j++) {
        const a = j / seg * Math.PI * 2;
        const radius = shoreRadius(cfg, a) * f;
        const x = Math.cos(a) * radius, z = Math.sin(a) * radius;
        const y = terrainHeight(cfg, x, z);
        positions.push(x, y, z);
        uvs.push(x * .34, z * .34);
        const c = grass.clone();
        c.offsetHSL(Math.sin(a * 4 + f * 8) * .012, .02 * Math.sin(x * 1.4), Math.sin(a * 7 + f * 11) * .035 + Math.sin(x * 2.3 + z * 1.7) * .018);
        const beachMix = THREE.MathUtils.smoothstep(f, .72, .91);
        beaches.push(beachMix);
        c.lerp(sand, beachMix);
        /* 坡度大的地方露出岩石：采样四个方向的高度差，而不是只按岛屿风格涂色 */
        if (!cfg.ai && f < .84) {
          const e = .18;
          const sx = (terrainHeight(cfg, x + e, z) - terrainHeight(cfg, x - e, z)) / (2 * e);
          const sz = (terrainHeight(cfg, x, z + e) - terrainHeight(cfg, x, z - e)) / (2 * e);
          const slope = Math.hypot(sx, sz);
          c.lerp(rock, THREE.MathUtils.smoothstep(slope, .5, 1.35) * .72);
        }
        if (cfg.style === "cliffs" && f < .7 && y > 1.05) c.lerp(rock, .32);
        if (cfg.ai) {
          /* 山体上部是深蓝灰玄武岩，山脚才恢复草地；火山口内壁更暗，边缘带一点矿物蓝 */
          const basalt = new THREE.Color(0x879198);
          const darkBasalt = new THREE.Color(0x62707A);
          const rockMix = 1 - THREE.MathUtils.smoothstep(f, .48, .72);
          c.lerp(f < .3 ? darkBasalt : basalt, rockMix * .82);
          if (f < .3) c.offsetHSL(.015, .08, Math.sin(a * 9 + f * 22) * .025);
        }
        colors.push(c.r, c.g, c.b);
      }
    }
    for (let r = 0; r < rings; r++) {
      for (let j = 0; j < seg; j++) {
        const next = (j + 1) % seg;
        const a = r * seg + j, b = r * seg + next;
        const c = (r + 1) * seg + j, d = (r + 1) * seg + next;
        indices.push(a, b, c, b, d, c);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute("aBeach", new THREE.Float32BufferAttribute(beaches, 1));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  function makeCliffs(cfg) {
    const seg = cfg.main ? 72 : 36;
    const positions = [], colors = [], uvs = [], indices = [];
    const topColor = new THREE.Color(cfg.ai ? 0x53616A : 0xE4D0A0);
    const bottomColor = new THREE.Color(cfg.ai ? 0x303D47 : 0x9D9A80);
    for (let j = 0; j < seg; j++) {
      const a = j / seg * Math.PI * 2;
      const r = shoreRadius(cfg, a);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      positions.push(x, terrainHeight(cfg, x, z), z, x * .84, -1.45, z * .84);
      uvs.push(j / seg * 10, 0, j / seg * 10, 1.4);
      colors.push(topColor.r, topColor.g, topColor.b, bottomColor.r, bottomColor.g, bottomColor.b);
    }
    for (let j = 0; j < seg; j++) {
      const n = (j + 1) % seg;
      indices.push(j * 2, n * 2, j * 2 + 1, n * 2, n * 2 + 1, j * 2 + 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices); geo.computeVertexNormals();
    const cliffs = new THREE.Mesh(geo, cliffMat);
    cliffs.castShadow = !!cfg.main;
    cliffs.receiveShadow = true;
    return cliffs;
  }

  function makeShoreFoam(cfg) {
    const seg = 64, positions = [], indices = [];
    for (let j = 0; j < seg; j++) {
      const a = j / seg * Math.PI * 2;
      const r = shoreRadius(cfg, a);
      positions.push(Math.cos(a) * r * .98, .075, Math.sin(a) * r * .98);
      positions.push(Math.cos(a) * r * 1.13, .075, Math.sin(a) * r * 1.13);
    }
    for (let j = 0; j < seg; j++) {
      const n = (j + 1) % seg;
      indices.push(j * 2, n * 2, j * 2 + 1, n * 2, n * 2 + 1, j * 2 + 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    const foam = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: foamTexture, color: 0xF2FFF8, transparent: true, opacity: cfg.main ? .48 : .32, side: THREE.DoubleSide, depthWrite: false }));
    foam.renderOrder = 2;
    shoreFoams.push({ mesh: foam, base: foam.material.opacity, phase: (cfg.x || 0) * 1.3 + (cfg.z || 0) * .7 });
    return foam;
  }

  function makeShallows(cfg) {
    const geo = new THREE.CircleGeometry(1, 48);
    const pos = geo.attributes.position;
    for (let i = 1; i < pos.count; i++) {
      const a = -Math.atan2(pos.getY(i), pos.getX(i));
      const r = shoreRadius(cfg, a) * 1.52;
      pos.setX(i, Math.cos(a) * r);
      pos.setY(i, -Math.sin(a) * r);
    }
    const shallows = new THREE.Mesh(geo, shallowMat);
    shallows.rotation.x = -Math.PI / 2;
    shallows.position.y = -1.42;
    shallows.renderOrder = 0;
    return shallows;
  }

  function makeIsland(cfg) {
    const g = new THREE.Group();
    const R = cfg.r;
    if (cfg.main) g.userData.moduleId = cfg.id;

    const terrain = new THREE.Mesh(makeTerrainGeometry(cfg), terrainMat);
    terrain.castShadow = !!cfg.main;
    terrain.receiveShadow = true;
    g.add(terrain);
    g.add(makeCliffs(cfg));
    g.add(makeShoreFoam(cfg));
    g.add(makeShallows(cfg));

    const b = makeBatch();
    const rnd = mulberry32((cfg.seed || 1) * 7919 + 17);
    const pick = arr => arr[Math.floor(rnd() * arr.length)];
    const ground = (x, z) => terrainHeight(cfg, x, z);
    if (window.__pbrDiag) window.__pbrDiag.islands?.push({ id: cfg.id || `sat-${cfg.x}-${cfg.z}`, group: g, cfg });
    const taken = [];
    const free = (x, z, r) => taken.every(t => Math.hypot(t[0] - x, t[1] - z) > t[2] + r);
    const claim = (x, z, r) => taken.push([x, z, r]);
    const put = (name, x, z, scale = 1, ry = rnd() * 6.283, rx = 0, rz = 0, sink = 0, tintMap = null) =>
      b.add(name, x, ground(x, z) - sink, z, ry, scale, rx, rz, tintMap);
    /* 在环带内随机撒点，避开已占用的位置 */
    const scatter = (names, count, rMin, rMax, foot, sMin = 1, sMax = 1, lean = 0) => {
      for (let i = 0; i < count; i++) {
        for (let k = 0; k < 14; k++) {
          const a = rnd() * 6.283, rr = R * (rMin + rnd() * (rMax - rMin));
          const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
          if (!free(x, z, foot)) continue;
          claim(x, z, foot);
          put(pick(names), x, z, sMin + rnd() * (sMax - sMin), rnd() * 6.283, (rnd() - .5) * lean, (rnd() - .5) * lean, .02);
          break;
        }
      }
    };
    const ctx = { R, rnd, pick, put, scatter, claim, free, ground };

    if (cfg.ai) {
      decorateAIVolcano(b, cfg, ctx);
      addAIRig(g, cfg);
    } else if (!cfg.main) {
      scatter(PALMS, 1, .1, .45, .45, .8, 1.05, .14);
      scatter(["rockmoss", "rockmoss2", "rockmoss3"], 2, .35, .82, .3, .9, 1.4);
      scatter(["bush2"], 1, .2, .6, .35);
      scatter(GRASSES, 3, .1, .8, .14, .9, 1.3);
    } else if (cfg.islet) {
      decorateIslet(b, cfg, ctx);
    } else {
      decorateMain(b, cfg, ctx);
    }
    g.add(b.build(true));
    if (cfg.main) addContactShadow(g, R);

    g.userData.labelY = cfg.ai ? 11.4 : cfg.islet ? 5.2 : 5.0;
    g.userData.topY = cfg.ai ? 4.6 : 1.05;
    g.userData.islandR = R;
    g.position.set(cfg.x, 0, cfg.z);
    return g;
  }

  /* 岛根接触阴影：真实阴影之外再压一层柔和的青黑色，让岛体与海面分得开 */
  function addContactShadow(group, R) {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const ctx = c.getContext("2d");
    const grad = ctx.createRadialGradient(64, 64, 10, 64, 64, 64);
    grad.addColorStop(0, "rgba(24, 58, 62, .5)");
    grad.addColorStop(.58, "rgba(24, 58, 62, .24)");
    grad.addColorStop(1, "rgba(24, 58, 62, 0)");
    ctx.fillStyle = grad; ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(R * 3.25, R * 3.25),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: .72, depthWrite: false })
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = -1.5;
    mesh.renderOrder = 0;
    group.add(mesh);
  }

  /* AI 主岛：保留环岛绿地，山体用深色岩石、晶体和蓝色数据纹路强调「计算中枢」 */
  function decorateAIVolcano(b, cfg, { R, rnd, put, scatter, claim, ground }) {
    /* 山口锯齿状玄武岩：沿着环形山沿摆放，高低错落 */
    for (let i = 0; i < 10; i++) {
      const a = i / 10 * Math.PI * 2 + (rnd() - .5) * .18;
      const rr = R * (.255 + rnd() * .035);
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      const h = .65 + rnd() * .75, w = .24 + rnd() * .22;
      const y = ground(x, z);
      b.geo(cone(w, h, 5, i % 2 ? "#46545E" : "#596771"), x, y + h * .34, z, 0, rnd() * 6.283, (rnd() - .5) * .16);
      claim(x, z, .45);
    }
    /* 四条从山脚通向山口的能量脉络：一小段一小段贴着地形走，像数据在山体上流动 */
    for (let k = 0; k < 4; k++) {
      const a = k / 4 * Math.PI * 2 + .35;
      for (let j = 0; j < 10; j++) {
        const f = .32 + j * .038;
        const rr = R * f;
        const x = Math.cos(a + Math.sin(j * .7) * .025) * rr;
        const z = Math.sin(a + Math.sin(j * .7) * .025) * rr;
        const y = ground(x, z) + .035;
        const len = .2 + (j % 3) * .07;
        b.geo(box(.055, .026, len, "#43D9F2"), x, y, z, 0, -a, 0, 1, 1, 1, true);
      }
    }
    /* 山坡上的数据节点：暗色底座 + 蓝色晶体 */
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2 + .18;
      const rr = R * .56;
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      const y = ground(x, z);
      b.geo(cyl(.22, .28, .18, 6, "#34434C"), x, y + .06, z);
      b.geo(tint(new THREE.OctahedronGeometry(.17, 0), "#54DFFF", false), x, y + .38, z, 0, a, 0, 1, 1.45, 1, true);
      claim(x, z, .38);
    }
    /* 环岛植被只种在绿色外环，不覆盖火山岩 */
    scatter(PALMS, 8, .68, .86, .45, .82, 1.12, .12);
    scatter(BUSHES, 6, .64, .86, .36, .85, 1.15);
    scatter(GRASSES, 14, .62, .88, .14, .9, 1.3);
    scatter(["flowers"], 5, .66, .86, .18, .9, 1.25);
    scatter(ROCKS, 6, .74, .94, .28, .8, 1.35);
    for (let i = 0; i < 12; i++) {
      const a = rnd() * 6.283, rr = R * (1.03 + rnd() * .1);
      put(["rock2", "rock3", "rock4"][i % 3], Math.cos(a) * rr, Math.sin(a) * rr, 1.1 + rnd() * .7, rnd() * 6.283, 1, 0, .2);
    }
  }

  function addAIRig(group, cfg) {
    const rig = new THREE.Group();
    const craterY = terrainHeight(cfg, 0, 0);
    const baseY = craterY + 3.35;
    rig.position.y = baseY;
    rig.scale.setScalar(1.18);
    group.add(rig);

    const glowCanvas = document.createElement("canvas");
    glowCanvas.width = glowCanvas.height = 128;
    const gc = glowCanvas.getContext("2d");
    const gg = gc.createRadialGradient(64, 64, 0, 64, 64, 64);
    gg.addColorStop(0, "rgba(190,248,255,.95)");
    gg.addColorStop(.2, "rgba(74,211,255,.55)");
    gg.addColorStop(.52, "rgba(30,139,255,.18)");
    gg.addColorStop(1, "rgba(30,139,255,0)");
    gc.fillStyle = gg; gc.fillRect(0, 0, 128, 128);
    const glowSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(glowCanvas), color: 0x8BEAFF,
      transparent: true, opacity: .8, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    glowSprite.scale.set(7.5, 7.5, 1);
    rig.add(glowSprite);

    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x43C9F4, emissive: 0x087DFF, emissiveIntensity: 2.2,
      roughness: .2, metalness: .16, transparent: true, opacity: .94,
    });
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(.66, 1), coreMat);
    core.castShadow = false;
    rig.add(core);

    const wire = new THREE.Mesh(
      new THREE.IcosahedronGeometry(.94, 1),
      new THREE.MeshBasicMaterial({ color: 0x9BF2FF, wireframe: true, transparent: true, opacity: .3, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    rig.add(wire);

    const glowMatBlue = new THREE.MeshBasicMaterial({ color: 0x54DFFF, transparent: true, opacity: .55, blending: THREE.AdditiveBlending, depthWrite: false });
    const rings = [];
    const ringSpecs = [
      { r: 1.48, tube: .025, rx: Math.PI / 2.15, ry: .12, rz: 0, arc: Math.PI * 1.65 },
      { r: 1.95, tube: .018, rx: .52, ry: .4, rz: .2, arc: Math.PI * 1.35 },
      { r: 2.35, tube: .012, rx: Math.PI / 2, ry: 0, rz: 0, arc: Math.PI * 2 },
    ];
    ringSpecs.forEach((s, i) => {
      const pivot = new THREE.Group();
      pivot.rotation.set(s.rx, s.ry, s.rz);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(s.r, s.tube, 6, 96, s.arc), glowMatBlue.clone());
      ring.material.opacity = i === 2 ? .24 : .55;
      pivot.add(ring);
      const satellite = new THREE.Mesh(new THREE.OctahedronGeometry(.11, 0), glowMatBlue.clone());
      satellite.position.set(s.r, 0, 0);
      pivot.add(satellite);
      rig.add(pivot);
      rings.push(pivot);
    });

    /* 山口上方的两层全息环，把「火山口」和「AI 核心」在视觉上连起来 */
    const holoMat = new THREE.MeshBasicMaterial({ color: 0x42D7F4, transparent: true, opacity: .26, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
    for (const [r, y] of [[1.22, -1.62], [1.78, -1.92]]) {
      const disc = new THREE.Mesh(new THREE.RingGeometry(r, r + .045, 80), holoMat.clone());
      disc.rotation.x = -Math.PI / 2;
      disc.position.y = y;
      rig.add(disc);
    }

    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(.16, .62, 3.4, 24, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x56DDF7, transparent: true, opacity: .075, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    beam.position.y = -1.15;
    rig.add(beam);

    /* 上浮的数据粒子：使用 Points，成本低且远处也能看到核心在运转 */
    const count = isCoarse ? 26 : 44;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, r = .7 + Math.random() * 1.7;
      positions[i * 3] = Math.cos(a) * r;
      positions[i * 3 + 1] = -2 + Math.random() * 4.2;
      positions[i * 3 + 2] = Math.sin(a) * r;
    }
    const pgeo = new THREE.BufferGeometry();
    pgeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const particles = new THREE.Points(pgeo, new THREE.PointsMaterial({
      color: 0xA4F2FF, size: .075, transparent: true, opacity: .72,
      blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true,
    }));
    rig.add(particles);

    const light = new THREE.PointLight(0x43CFFF, 18, 12, 2);
    light.position.y = .2;
    rig.add(light);

    aiRig = { rig, core, coreMat, wire, rings, particles, light, glowSprite, baseY };
  }

  function updateAIRig(t) {
    if (!aiRig) return;
    const { core, coreMat, wire, rings, particles, light, glowSprite } = aiRig;
    const pulse = .5 + .5 * Math.sin(t * 1.7);
    core.position.y = Math.sin(t * 1.25) * .1;
    core.rotation.y = t * .34;
    core.rotation.x = Math.sin(t * .42) * .18;
    wire.rotation.y = -t * .22;
    wire.rotation.z = t * .1;
    coreMat.emissiveIntensity = 1.55 + pulse * .65;
    light.intensity = 18 + pulse * 9;
    glowSprite.material.opacity = .62 + pulse * .22;
    glowSprite.scale.setScalar(7.1 + pulse * .55);
    rings.forEach((r, i) => {
      r.rotation.z += (i % 2 ? -1 : 1) * .0025 * (i + 1);
      r.rotation.y += .0012 * (i + 1);
    });
    particles.rotation.y = t * .07;
    particles.material.opacity = .52 + pulse * .28;
  }

  function decorateIslet(b, cfg, { R, rnd, put, scatter, claim }) {
    /* 主题小岛：按 kind 换一套小场景（营地 / 集市 / 沙滩），整体绕岛心转 rot 角度，
       模块色旗帜标识分类，每座小岛的朝向都不同 */
    const rot = cfg.rot || 0, c = Math.cos(rot), s = Math.sin(rot);
    const P = (x, z, foot) => {
      const X = x * c - z * s, Z = x * s + z * c;
      if (foot) claim(X, Z, foot);
      return [X, Z];
    };
    const [fx, fz] = P(R * .42, R * .34, .3);
    put("flag", fx, fz, .82, rnd() * 6.283, 0, 0, .05, { LightRed: cfg.color });
    const [sx, sz] = P(-R * .5, R * .42, .3);
    put("sign", sx, sz, .8, rnd() * 6.283);
    if (cfg.kind === "stall") {
      /* 集市：货箱 + 围栏 + 火把，像一个校园小服务站 */
      const [ax, az] = P(-.3, -.3, .5); put("crate", ax, az, 1.05, rot);
      const [bx, bz] = P(.5, -.5, .45); put("crate", bx, bz, .9, rot + 1.1);
      const [cx, cz] = P(.15, .5, .4); put("fence", cx, cz, 1, rot + .3);
      const [dx, dz] = P(-.95, -.05, .3); put("torch_fire", dx, dz, .8);
    } else if (cfg.kind === "beach") {
      /* 沙滩：遮阳伞 + 浴巾 + 冲浪板，篝火在另一侧 */
      const [ax, az] = P(-.2, -.25, 1.25); addBeachSet(b, cfg, ax, az, rot + .6);
      const [bx, bz] = P(R * .55, -R * .45, .5); put("bonfire_fire", bx, bz, .6);
    } else {
      /* 营地：帐篷 + 篝火 */
      const [tx, tz] = P(-.35, -.25, 1.4);
      b.add("tent", tx, terrainHeight(cfg, tx, tz) - .03, tz, rot + rnd() * .6 - .3 + (rnd() < .5 ? Math.PI : 0), .86);
      const [bx, bz] = P(R * .55, -R * .45, .5); put("bonfire_fire", bx, bz, .62);
    }
    scatter(PALMS, 2, .45, .82, .55, .82, 1.1, .16);
    scatter(BUSHES, 2, .3, .8, .38, .85, 1.15);
    scatter(GRASSES, 5, .1, .86, .14, .9, 1.3);
    scatter(["flowers"], 2, .2, .8, .18, .9, 1.3);
    scatter(["plant", "plant3"], 2, .25, .82, .22);
    scatter(ROCKS, 3, .72, .94, .26, .8, 1.3);
    scatter(["star"], 1, .8, .9, .15);
    for (let i = 0; i < 2; i++) {
      const a = rnd() * 6.283, rr = R * (1.04 + rnd() * .11);
      b.add(["rock2", "rock3", "rock4"][i % 3], Math.cos(a) * rr, -.22, Math.sin(a) * rr, rnd() * 6.283, 1.2 + rnd() * .8);
    }
  }

  function decorateMain(b, cfg, ctx) {
    const { R, rnd, pick, put, scatter, claim, free } = ctx;
    const angle = Math.atan2(cfg.x, cfg.z);   // 码头朝外
    const wide = cfg.style === "harbor";
    const dock = addDock(b, cfg, angle, wide);
    for (const d of [-.7, .9, 2.4, 3.9]) claim(dock.dx * (R + d), dock.dz * (R + d), wide ? 1.9 : 1.35);

    if (cfg.style === "lighthouse") {
      addLighthouse(b, cfg, -R * .2, 0, 1.12); claim(-R * .2, 0, 1.1);
      addHouse(b, cfg, R * .3, R * .12, .9, -.6, 0); claim(R * .3, R * .12, 1.2);
      put("sign", R * .5, R * .52, .85, 2.2); claim(R * .5, R * .52, .4);
      put("torch_fire", R * .5, -R * .38, .9); claim(R * .5, -R * .38, .3);
      put("sea-almond", R * .12, -R * .62, 1); claim(R * .12, -R * .62, 1.0);
      addBeachSet(b, cfg, -R * .58, R * .5, .8); claim(-R * .58, R * .5, 1.25);
      const [mx, mz] = dock.at(2.5, 2.05);
      addFloater("rowboat", cfg.x + mx, cfg.z + mz, angle + .1);
      const [cx, cz] = dock.at(1.3, .5);
      b.add("crate", cx, .62, cz, .4, 1);
    } else if (cfg.style === "village") {
      addHouse(b, cfg, -1.3, .1, 1.05, .35, 1); claim(-1.3, .1, 1.25);
      addHouse(b, cfg, .6, -.9, .8, -.55, 2); claim(.6, -.9, 1.1);
      addHouse(b, cfg, 1.3, 1.3, .72, .95, 3); claim(1.3, 1.3, 1.0);
      put("bonfire_fire", -.2, 1.5, .9); claim(-.2, 1.5, .6);
      put("fence", -1.9, 1.4, 1, 1.0); claim(-1.9, 1.4, .5);
      put("fence", -1.2, 2.2, 1, .3); claim(-1.2, 2.2, .5);
      put("crate", 2.1, .4, 1, .3); claim(2.1, .4, .35);
      put("crate", 2.3, .85, .9, 1.1); claim(2.3, .85, .35);
      put("sign", -.6, -2.7, .85, 2.6); claim(-.6, -2.7, .4);
      put("frangipani", -2.4, -1.9, 1); claim(-2.4, -1.9, 1.0);
    } else if (cfg.style === "cliffs") {
      addMountain(b, cfg, -.9, -.9, .95); claim(-.9, -.9, 1.7);
      addHouse(b, cfg, 1.7, .6, .75, -.8, 2); claim(1.7, .6, 1.0);
      b.add("tent", 1.6, terrainHeight(cfg, 1.6, -1.5) - .03, -1.5, 2.3, .85); claim(1.6, -1.5, 1.3);
      put("bonfire_fire", .1, 1.5, .8); claim(.1, 1.5, .55);
      [[.75, -.5, 2.4], [-1.9, -2.0, 2.8], [-.2, -2.45, 2.2]].forEach(([x, z, s], i) => {
        put("rock3", x, z, s, i * 1.3, 0, 0, .12); claim(x, z, .28 * s);
      });
      addBeachSet(b, cfg, -1.2, 2.5, 2.4); claim(-1.2, 2.5, 1.25);
    } else {
      addHouse(b, cfg, -.9, -.4, 1.1, .4, 3); claim(-.9, -.4, 1.35);
      addLighthouse(b, cfg, 1.4, -1.0, .62); claim(1.4, -1.0, .75);
      put("crate", .3, 1.5, 1, .2); claim(.3, 1.5, .35);
      put("crate", .75, 1.8, .95, 1.0); claim(.75, 1.8, .35);
      b.add("crate", .5, terrainHeight(cfg, .5, 1.65) + .38, 1.65, .6, .9);
      put("torch_fire", -2.0, 1.0, .9); claim(-2.0, 1.0, .3);
      put("torch_fire", .6, 2.5, .85); claim(.6, 2.5, .3);
      put("sign", -1.6, 2.2, .85, 1.2); claim(-1.6, 2.2, .4);
      const [c1x, c1z] = dock.at(1.6, -1.0), [c2x, c2z] = dock.at(2.1, -1.1), [rx, rz] = dock.at(3.9, 1.25);
      b.add("crate", c1x, .62, c1z, .3, 1);
      b.add("crate", c2x, .62, c2z, 1.2, .92);
      b.add("fishingrod", rx, .62, rz, angle, 1, .95, 0);
      const [lx, lz] = dock.at(2.2, 2.7), [bx, bz] = dock.at(2.7, -2.15);
      addFloater("lifeboat", cfg.x + lx, cfg.z + lz, angle + .08);
      addFloater("rowboat", cfg.x + bx, cfg.z + bz, angle - .12);
    }

    /* 植被与细节 */
    scatter(PALMS, cfg.style === "cliffs" ? 4 : 5, .4, .84, .4, .85, 1.18, .16);
    scatter(BUSHES, 4, .3, .82, .4, .85, 1.2);
    scatter(GRASSES, 11, .12, .86, .14, .85, 1.35);
    scatter(["flowers"], 5, .2, .82, .18, .9, 1.4);
    scatter(["plant", "plant3"], 3, .25, .84, .24, .85, 1.25);
    scatter(ROCKS, 3, .7, .93, .28, .8, 1.5);
    scatter(["star"], 2, .8, .9, .15);
    if (cfg.style === "village" || cfg.style === "lighthouse") scatter(["woodlog"], 1, .74, .86, .4, .8, 1);
    for (let i = 0; i < 10; i++) {
      const a = rnd() * 6.283, rr = R * (1.03 + rnd() * .11);
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      if (!free(x, z, .5)) continue;
      b.add(pick(["rock2", "rock3", "rock4"]), x, -.22, z, rnd() * 6.283, 1.2 + rnd() * 1.0);
    }
  }

  /* 码头：统一使用与场景同风格的程序化暖木码头（甲板面 y≈0.62，长 5.2）。
     曾接入写实 CC0 PBR 码头套件，但贴图过暗、锚点尺寸与周边木箱/钓竿/小船
     按 dock.at() 摆放的坐标系不一致，近景突兀，故全端沿用程序化版本。 */
  function addDock(b, cfg, angle, wide) {
    const R = cfg.r;
    const dx = Math.sin(angle), dz = Math.cos(angle);
    const px = dx * (R + 1.45), pz = dz * (R + 1.45);
    b.add(wide ? "dockwide" : "dock", px, .62, pz, angle, 1);
    /* 两侧木桩与金属箍。builder 使用岛屿局部坐标，不能再加 cfg.x/cfg.z */
    for (const d of [.15, 1.55, 2.95, 4.25]) {
      for (const side of [-1, 1]) {
        const o = side * (wide ? 1.02 : .72);
        const x = dx * (R + d) + dz * o, z = dz * (R + d) - dx * o;
        b.geo(cyl(.065, .08, 1.05, 7, "#765035"), x, .28, z);
        b.geo(cyl(.083, .083, .075, 7, "#71838A"), x, .64, z);
      }
    }
    for (const d of wide ? [-.2, 1.45, 2.1] : [.1, 1.45, 2.8]) {
      colliders.push({ x: cfg.x + dx * (R + d), z: cfg.z + dz * (R + d), r: wide ? 1.95 : 1.25 });
    }
    return { dx, dz, at: (d, o) => [dx * (R + d) + dz * o, dz * (R + d) - dx * o] };
  }

  const HOUSE_STYLES = [
    { wall: "#FFF3DC", roof: "#F2765A" },
    { wall: "#E3F4F7", roof: "#3FA7B8" },
    { wall: "#FFE7D1", roof: "#F2B84B" },
    { wall: "#F3ECFA", roof: "#8E7CC3" },
  ];

  function addHouse(b, cfg, x, z, s, rotY, styleIdx) {
    const st = HOUSE_STYLES[styleIdx % HOUSE_STYLES.length];
    const groundY = terrainHeight(cfg, x, z) - .06;
    /* 主建筑用带门廊、花圃和玻璃的精细平房；其余用轻量花园住宅。
       加载失败时自动回退到下面的程序化房屋，不会出现空岛。 */
    if (styleIdx === 0 && pbrModels.bungalow) {
      if (b.pbr("bungalow", x, groundY - .03, z, 0, rotY, 0, s * .94, s * .94, s * .94)) return;
    } else if (styleIdx !== 0 && pbrModels["garden-cottage"]) {
      if (b.pbr("garden-cottage", x, groundY, z, 0, rotY, 0, s * 1.03, s * 1.03, s * 1.03, st.wall)) return;
    }
    const P = placer(b, x, groundY + .01, z, rotY, s);
    P(box(1.34, .14, 1.2, "#D9CDB8"), 0, .07, 0);                 // 石基
    P(box(1.16, .78, 1.02, st.wall), 0, .53, 0);                  // 墙
    P(prism(1.44, .6, 1.24, st.roof), 0, .92, 0);                 // 人字屋顶
    P(box(.08, .08, 1.3, "#FFFFFF"), 0, 1.53, 0);                 // 屋脊
    P(box(.36, .52, .04, "#FFFFFF"), 0, .4, .515);                // 门框
    P(box(.26, .44, .05, "#8A5A3C"), 0, .36, .525);               // 门
    P(ball(.022, "#FFD23F", 6, 5), .08, .35, .56);                // 门把
    P(box(.52, .04, .26, st.roof), 0, .76, .63, .32);             // 雨棚
    for (const wx of [-.37, .37]) {
      P(box(.3, .3, .04, "#FFFFFF"), wx, .62, .515);              // 窗框
      P(box(.22, .22, .05, "#8FD8EC"), wx, .62, .52);             // 玻璃
      P(box(.06, .3, .045, st.roof), wx - .18, .62, .52);         // 百叶
      P(box(.06, .3, .045, st.roof), wx + .18, .62, .52);
      P(box(.3, .07, .1, "#B07A4E"), wx, .43, .57);               // 花箱
      P(ball(.04, "#FF8FB1", 6, 5), wx - .08, .49, .57);
      P(ball(.04, "#FFD34D", 6, 5), wx + .02, .5, .58);
      P(ball(.04, "#FF8FB1", 6, 5), wx + .1, .49, .57);
    }
    P(box(.04, .28, .28, "#FFFFFF"), .585, .62, 0);               // 侧窗
    P(box(.05, .2, .2, "#8FD8EC"), .59, .62, 0);
    P(box(.18, .52, .18, "#D9C7B2"), -.3, 1.22, -.16);            // 烟囱
    P(box(.24, .06, .24, st.roof), -.3, 1.5, -.16);
    P(box(.5, .08, .28, "#D9CDB8"), 0, .04, .7);                  // 台阶
    /* 近景可读的结构细节：屋檐阴影、窗台、墙角石、烟囱砖缝和墙板缝 */
    P(box(1.5, .055, 1.3, "#8A623F"), 0, .885, 0);
    P(box(.38, .045, .16, "#F4E7D2"), -.37, .445, .57);
    P(box(.38, .045, .16, "#F4E7D2"), .37, .445, .57);
    for (const sx of [-.59, .59]) {
      for (let k = 0; k < 3; k++) P(box(.075, .15, .075, k % 2 ? "#E7DCC8" : "#CBBDA6"), sx, .2 + k * .23, .49);
    }
    for (let k = 0; k < 3; k++) P(box(.19, .018, .19, "#A8947D"), -.3, 1.08 + k * .14, -.16);
    for (let k = 0; k < 4; k++) P(box(1.17, .012, .012, "#D8C9B6"), 0, .27 + k * .16, .516);
  }

  function addLighthouse(b, cfg, x, z, s) {
    const P = placer(b, x, terrainHeight(cfg, x, z) - .05, z, 0, s);
    const H = 2.5, N = 4, seg = H / N, top = .2 + H;
    P(cyl(.5, .58, .2, 10, "#D9CDB8"), 0, .1, 0);
    for (let i = 0; i < N; i++) {
      const r0 = .44 - .16 * (i / N), r1 = .44 - .16 * ((i + 1) / N);
      P(cyl(r1, r0, seg, 12, i % 2 ? "#F0554A" : "#FFFDF6"), 0, .2 + seg * (i + .5), 0);
    }
    P(cyl(.4, .36, .07, 12, "#3A4046"), 0, top + .035, 0);                    // 瞭望台
    P(torus(.37, .016, "#3A4046"), 0, top + .26, 0, Math.PI / 2);             // 栏杆
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * 6.283;
      P(cyl(.012, .012, .2, 5, "#3A4046"), Math.cos(a) * .37, top + .16, Math.sin(a) * .37);
    }
    P(cyl(.19, .19, .32, 8, "#FFE9A8"), 0, top + .23, 0, 0, 0, 0, true);      // 灯室
    for (let i = 0; i < 4; i++) {
      const a = i / 4 * 6.283 + .785;
      P(box(.03, .34, .03, "#3A4046"), Math.cos(a) * .2, top + .23, Math.sin(a) * .2);
    }
    P(cone(.3, .3, 8, "#F0554A"), 0, top + .54, 0);
    P(ball(.05, "#FFD23F", 6, 5), 0, top + .72, 0);
    P(box(.2, .36, .06, "#8A5A3C"), 0, .38, .43);                             // 门
    P(box(.13, .16, .05, "#8FD8EC"), 0, 1.25, .37);                           // 小窗
    P(box(.13, .16, .05, "#8FD8EC"), .3, 2.0, 0, 0, Math.PI / 2);
  }

  function addMountain(b, cfg, x, z, s) {
    const P = placer(b, x, terrainHeight(cfg, x, z) - .12, z, .4, s);
    P(cone(1.62, .55, 8, "#7FBF6B"), 0, .27, 0);
    P(cone(1.45, 2.9, 7, "#9FB2A8"), 0, 1.45, 0);
    P(cone(.56, .9, 7, "#F7FBF6"), 0, 2.52, 0);
    P(cone(.95, 1.9, 6, "#8EA69A"), 1.0, .95, .35);
    P(cone(.36, .56, 6, "#F7FBF6"), 1.0, 1.66, .35);
    P(cone(.7, 1.3, 6, "#AABBB0"), -.95, .65, .3);
  }

  /* 沙滩三件套：遮阳伞 + 浴巾 + 冲浪板 */
  function addBeachSet(b, cfg, x, z, rotY) {
    const P = placer(b, x, terrainHeight(cfg, x, z) - .02, z, rotY, 1);
    P(cyl(.022, .022, 1.2, 6, "#F4F0E6"), 0, .58, 0, 0, 0, .1);
    P(canopy(.7, .28), .06, 1.16, 0, 0, 0, .1);
    P(box(.95, .02, .5, "#FFFDF5"), .62, .03, .3);
    P(box(.95, .024, .09, "#5BC8D8"), .62, .032, .18);
    P(box(.95, .024, .09, "#5BC8D8"), .62, .032, .42);
    P(tint(new THREE.SphereGeometry(1, 10, 8).scale(.17, .7, .04), "#FFD23F", false), -.5, .5, .15, -.22, .5, 0);
    P(tint(new THREE.SphereGeometry(1, 8, 6).scale(.05, .66, .05), "#FFFDF5", false), -.5, .5, .15, -.22, .5, 0);
  }

  /* ---------- 随波起伏的漂浮物 ---------- */
  /* 漂浮物自身的占地半径（半长与半宽的斜边），小船不会从它们身上穿过去 */
  const FLOATER_R = { rowboat: 1.25, lifeboat: .85, raft: 1.45 };

  function addFloater(name, x, z, heading, y = -.08, scale = 1) {
    const g = spawnModel(name);
    if (!g.children.length) return;
    if (["rowboat", "lifeboat"].includes(name)) {
      const trimMat = new THREE.MeshStandardMaterial({ color: name === "lifeboat" ? 0xF4F0E6 : 0xE2BC86, roughness: .68, metalness: .02 });
      const trimL = new THREE.Mesh(new THREE.BoxGeometry(.055, .065, 1.65), trimMat);
      trimL.position.set(-.55, .19, 0);
      const trimR = trimL.clone(); trimR.position.x = .55;
      g.add(trimL, trimR);
    }
    g.scale.setScalar(scale);
    g.position.set(x, y, z);
    g.rotation.order = "YXZ";   // 先横摇、纵摇，再按朝向转：摇晃发生在船自己的前后/左右方向上
    g.rotation.y = heading;
    scene.add(g);
    floaters.push({ group: g, y, phase: floaters.length * 1.7 });
    colliders.push({ x, z, r: (FLOATER_R[name] || 1.2) * scale });
  }

  function addBuoy(x, z) {
    const b = makeBatch();
    b.geo(cyl(.17, .2, .3, 10, "#F0554A"), 0, .05, 0);
    b.geo(cyl(.205, .205, .09, 10, "#FFFDF5"), 0, .08, 0);
    b.geo(cone(.13, .32, 8, "#F0554A"), 0, .36, 0);
    b.geo(ball(.05, "#FFD23F", 6, 5), 0, .55, 0);
    const g = b.build(false);
    g.position.set(x, 0, z);
    g.rotation.order = "YXZ";
    scene.add(g);
    floaters.push({ group: g, y: -.06, phase: floaters.length * 1.3 });
    colliders.push({ x, z, r: .3 });
  }

  /* 随浪起伏：高度跟着浪走，再按前后/左右两点的浪高差算出纵摇和横摇 */
  function updateFloaters(t) {
    floaters.forEach(f => {
      const p = f.group.position, ry = f.group.rotation.y;
      const fx = Math.sin(ry), fz = Math.cos(ry);
      const ahead = waterHeight(p.x + fx * .7, p.z + fz * .7, t), behind = waterHeight(p.x - fx * .7, p.z - fz * .7, t);
      const right = waterHeight(p.x + fz * .4, p.z - fx * .4, t), left = waterHeight(p.x - fz * .4, p.z + fx * .4, t);   // 右舷方向是 (fz, -fx)
      p.y = f.y + waterHeight(p.x, p.z, t);
      f.group.rotation.x = Math.atan2(behind - ahead, 1.4) * .8;   // 船头随浪抬起
      f.group.rotation.z = Math.atan2(right - left, .8) * .8;      // 哪边浪高哪边抬起
    });
  }

  /* ---------- 云、涟漪、小船 ---------- */
  function buildClouds() {
    const names = ["cloud1", "cloud2", "cloud3", "cloud4", "cloud2", "cloud1", "cloud4"];
    names.forEach((name, i) => {
      const g = spawnModel(name, cloudMat);
      if (!g.children.length) return;
      const ring = 50 + (i % 3) * 8;
      g.scale.setScalar(.9 + (i % 4) * .16);
      scene.add(g);
      clouds.push({ group: g, ring, angle: i / names.length * 6.283 + i * .3, y: 15 + (i % 3) * 2.6, speed: .017 + (i % 3) * .006 });
    });
  }

  function createRipple(x, z, size = 3, life = 1.8) {
    const mesh = new THREE.Mesh(
      new THREE.RingGeometry(.34, .42, 36),
      new THREE.MeshBasicMaterial({ color: 0xE7FFF7, transparent: true, opacity: .62, side: THREE.DoubleSide, depthWrite: false })
    );
    mesh.rotation.x = -Math.PI / 2; mesh.position.set(x, .16, z); mesh.renderOrder = 3; scene.add(mesh);
    ripples.push({ mesh, age: 0, life, size });
  }

  function buildBoat() {
    const g = spawnModel("boat_sail");
    if (!g.children.length) {
      /* 模型缺失时的兜底：简单船体 */
      g.add(new THREE.Mesh(tint(new THREE.BoxGeometry(1.1, .42, 2), "#F4D6A6"), modelMat));
      const sail = new THREE.Mesh(tint(new THREE.ConeGeometry(.5, 1.4, 3), "#FFFDF5"), modelMat);
      sail.position.y = 1.1; g.add(sail);
    }
    g.position.set(24, .1, 4);
    g.rotation.order = "YXZ";   // 先横摇、纵摇，再按朝向转
    scene.add(g);
    /* 小船就是「大模型课堂」的入口：船上方跟一个可点的标签 */
    const tagEl = document.createElement("button");
    tagEl.type = "button";
    tagEl.className = "boat-tag";
    tagEl.setAttribute("aria-label", "打开大模型课堂");
    tagEl.innerHTML = `<span class="ico"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10 12 5 2 10l10 5 10-5z"/><path d="M6 12v5c0 1 2.5 3 6 3s6-2 6-3v-5"/></svg></span><span class="nm">大模型课堂</span><span class="sub">点我上课</span>`;
    tagEl.addEventListener("click", e => { e.stopPropagation(); if (onClassroomCb) onClassroomCb(); });
    wildlifeLayer.appendChild(tagEl);
    boat = { group: g, heading: Math.PI, speed: 0, mode: "auto", autoAngle: 1.12, tagEl, near: false };
  }

  /* 船体按船头/船身/船尾三个采样圆参与碰撞：被推开的同时会被「掰」着绕开障碍，不会插进码头或小艇 */
  const HULL = [.74, 0, -.74], HULL_R = .6;
  function collideBoat(dt, px, pz, ph) {
    const p = boat.group.position;
    let fx = Math.sin(boat.heading), fz = Math.cos(boat.heading);
    const lead = boat.speed >= 0 ? 1 : -1;   // 前进时船头先碰到障碍，倒船时船尾先碰到
    let torque = 0;
    /* 反复推开，直到三个采样圆都不再压着任何障碍；实在推不开（被夹住）就返回 false */
    const settle = () => {
      for (let pass = 0; pass < 4; pass++) {
        let touching = false;
        for (const off of HULL) {
          for (const c of colliders) {
            const dx = p.x + fx * off - c.x, dz = p.z + fz * off - c.z;
            const d = Math.hypot(dx, dz), min = c.r + HULL_R;
            if (d >= min - 1e-6 || d < 1e-4) continue;
            const pen = min - d, nx = dx / d, nz = dz / d;
            p.x += nx * pen; p.z += nz * pen;
            touching = true;   // 任何一轮只要还在推开，就不能提前判定为「已合法」
            if (pass === 0) {
              torque += (fz * nx - fx * nz) * off * pen;
              const into = -(nx * fx + nz * fz) * lead * (off < 0 ? -1 : 1);
              if (into > .8 && Math.abs(boat.speed) > 2) boat.speed *= -.3;   // 正面撞上：弹回一点
            }
          }
        }
        if (!touching) return true;
      }
      return HULL.every(off => colliders.every(c =>
        Math.hypot(p.x + fx * off - c.x, p.z + fz * off - c.z) >= c.r + HULL_R - .01));
    };
    /* 被夹住时退回本帧起点（上一帧的合法位置与朝向），所以无论怎么开都不会穿进障碍 */
    const back = () => {
      p.x = px; p.z = pz; boat.heading = ph; fx = Math.sin(ph); fz = Math.cos(ph);
      settle(); boat.speed *= -.3;
    };
    if (!settle()) return back();
    const turn = Math.max(-1.5 * dt, Math.min(1.5 * dt, torque * 1.4));
    if (!turn) return;
    boat.heading += turn; fx = Math.sin(boat.heading); fz = Math.cos(boat.heading);
    if (!settle()) back();   // 转过去会压到障碍：整体退回
  }

  /* 自动巡航半径：这条圆线不经过任何岛、码头、礁石和小艇 */
  const ORBIT_R = 24.5;

  function updateBoat(dt, t) {
    if (!boat) return;
    let moving = true;
    const isManual = boat.mode === "manual";
    const px = boat.group.position.x, pz = boat.group.position.z, ph = boat.heading;   // 本帧起点

    if (isManual) {
      const forward = keys.has("KeyW") || keys.has("ArrowUp");
      const back = keys.has("KeyS") || keys.has("ArrowDown");
      const left = keys.has("KeyA") || keys.has("ArrowLeft");
      const right = keys.has("KeyD") || keys.has("ArrowRight");
      const wanted = forward ? 8 : back ? -3.5 : 0;
      boat.speed += (wanted - boat.speed) * Math.min(1, dt * 2.6);
      if (left) boat.heading += dt * 1.5;
      if (right) boat.heading -= dt * 1.5;
      boat.group.position.x += Math.sin(boat.heading) * boat.speed * dt;
      boat.group.position.z += Math.cos(boat.heading) * boat.speed * dt;
      moving = Math.abs(boat.speed) > .35;
      // 相机只跟随位置，不跟随朝向，保证前进/后退在画面上可见
      desTarget.set(boat.group.position.x, 1.2, boat.group.position.z);
    } else {
      boat.autoAngle += dt * (reducedMotion ? .018 : .05);
      const a = boat.autoAngle;
      const x = Math.cos(a) * ORBIT_R, z = Math.sin(a) * ORBIT_R;
      const dx = -Math.sin(a) * ORBIT_R, dz = Math.cos(a) * ORBIT_R;
      boat.group.position.x = x; boat.group.position.z = z;
      boat.heading = Math.atan2(dx, dz);
      boat.speed = 1.6;
      if (boat.mode === "explore") desTarget.set(x, 1.4, z);
    }

    const dist = Math.hypot(boat.group.position.x, boat.group.position.z);
    if (dist > 56) { boat.group.position.x *= 56 / dist; boat.group.position.z *= 56 / dist; boat.speed *= -.2; }
    if (isManual) collideBoat(dt, px, pz, ph);

    boat.group.rotation.y = boat.heading;
    /* 骑在浪上：高度跟着浪走，船头/船尾、左右两舷的浪高差决定纵摇和横摇 */
    const bx = boat.group.position.x, bz = boat.group.position.z;
    const fx = Math.sin(boat.heading), fz = Math.cos(boat.heading);
    const ahead = waterHeight(bx + fx * .9, bz + fz * .9, t), behind = waterHeight(bx - fx * .9, bz - fz * .9, t);
    const right = waterHeight(bx + fz * .4, bz - fx * .4, t), left = waterHeight(bx - fz * .4, bz + fx * .4, t);
    boat.group.position.y = -.07 + waterHeight(bx, bz, t);
    boat.group.rotation.x = Math.atan2(behind - ahead, 1.8) * .75;
    boat.group.rotation.z = Math.atan2(right - left, .8) * .75;

    /* 开船（探索/驾驶）时鱼群标签展开最新点评；标签位置由 updateMoveTags 统一计算 */
    const near = boat.mode !== "auto";
    if (near !== boat.near) { boat.near = near; wildlifeLayer.classList.toggle("close", near); }

    wakeTimer -= dt;
    if (moving && wakeTimer <= 0 && !reducedMotion) {
      const bx = boat.group.position.x - Math.sin(boat.heading) * 1.3;
      const bz = boat.group.position.z - Math.cos(boat.heading) * 1.3;
      createRipple(bx, bz, 2.3, 1.5);
      wakeTimer = .42;
    }

    updateProbes();
    updateSpeedHud();
  }

  /* 靠近小岛 → 水蓝色信息卡 + 光环 */
  let activeProbe = null;
  function updateProbes() {
    const showProbes = boat.mode !== "auto";
    let best = null, bestD = Infinity;
    islands.forEach(it => {
      const d = Math.hypot(boat.group.position.x - it.group.position.x, boat.group.position.z - it.group.position.z);
      const threshold = (it.group.userData.islandR || 4) + (it.ai ? 8.5 : 11.5);
      const near = showProbes && d < threshold;
      if (near && d < bestD) { bestD = d; best = it; }
      if (it.glow) {
        const target = near ? .6 : 0;
        it.glow.material.opacity += (target - it.glow.material.opacity) * .12;
      }
    });

    if (best !== activeProbe) {
      if (activeProbe) hideProbe(activeProbe);
      activeProbe = best;
      if (best) {
        fillProbe(best);
        best.probeEl.classList.add("visible");
      }
    }
    if (activeProbe) positionProbe(activeProbe);
  }

  function fillProbe(it) {
    const list = it.probeEl.querySelector(".probe-list");
    const rows = newsItems.filter(n => n.module === it.cfg.id).slice(0, 2);
    list.innerHTML = rows.map((n, index) => `<button type="button" class="probe-row" data-news-index="${index}"><span>${escapeHtml(n.title)}</span></button>`).join("")
      || `<div class="probe-row"><span>这里还没有新消息</span></div>`;
    list.querySelectorAll("[data-news-index]").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        const item = rows[Number(btn.dataset.newsIndex)];
        if (item && onNewsCb) onNewsCb(item);
        else onSelectCb(it.cfg.id);
      });
    });
    it.probeW = it.probeEl.offsetWidth || 232;
    it.probeH = it.probeEl.offsetHeight || 110;
  }

  function positionProbe(it) {
    const v = new THREE.Vector3(it.group.position.x, it.group.userData.labelY + .9, it.group.position.z).project(camera);
    /* 信息卡以锚点为底边向上展开：左右不出屏，上方不压到顶栏 */
    const hw = (it.probeW || 232) / 2 + 8;
    const sx = Math.max(hw, Math.min(innerWidth - hw, (v.x * .5 + .5) * innerWidth));
    const sy = (-v.y * .5 + .5) * innerHeight;
    const visible = v.z < 1 && v.z > -1 && Math.abs(v.x) < .95 && sy > 64 + (it.probeH || 110) && sy < innerHeight - 24;
    it.probeEl.classList.toggle("in-view", visible);
    if (visible) {
      it.probeEl.style.left = sx + "px";
      it.probeEl.style.top = sy + "px";
    }
  }

  /* 显隐只认 class：内联 opacity 会盖过 CSS，停用后的旧卡会一直留在屏幕上 */
  function hideProbe(it) {
    if (it && it.probeEl) it.probeEl.classList.remove("visible", "in-view");
  }

  function hideProbes() {
    activeProbe = null;
    islands.forEach(it => {
      hideProbe(it);
      if (it.glow) it.glow.material.opacity = 0;
    });
    const hud = document.getElementById("speedHud");
    if (hud) hud.classList.remove("visible");
  }

  function updateSpeedHud() {
    const hud = document.getElementById("speedHud");
    if (!hud) return;
    const active = boat.mode !== "auto";
    hud.classList.toggle("visible", active);
    if (!active) return;
    const knots = Math.abs(boat.speed * 1.9);
    hud.querySelector(".spd-num").textContent = knots.toFixed(1);
    hud.querySelector(".spd-mode").textContent = boat.mode === "manual" ? "手动驾驶" : "自动探索";
    const bar = hud.querySelector(".spd-bar span");
    if (bar) bar.style.width = Math.min(100, knots * 11) + "%";
  }

  const driveHint = () => (isCoarse ? "方向键可手动驾驶" : "WASD 可手动驾驶");

  InfoScene.toggleExplore = function () {
    if (!boat) return "auto";
    if (boat.mode === "auto") { boat.mode = "explore"; desTarget.set(boat.group.position.x, 1.4, boat.group.position.z); desTheta = .95; desRadius = 26; desPhi = .84; }
    else { boat.mode = "auto"; boat.speed = 1.6; InfoScene.resetView(); hideProbes(); }
    lastInteract = performance.now();
    document.getElementById("centerHint")?.classList.add("hide");
    onStatusCb(boat.mode === "auto" ? "已回到总览" : "探索模式 · 靠近小岛会浮出信息，" + driveHint());
    return boat.mode;
  };
  InfoScene.toggleSailing = InfoScene.toggleExplore;

  InfoScene.enterManual = function () {
    if (!boat || boat.mode === "manual") return;
    boat.mode = "manual";
    boat.speed = Math.min(boat.speed, 3);
    desRadius = 17; desPhi = .88;   // 只在进入手动驾驶时设置一次，之后滚轮/双指可自由缩放
    onStatusCb("手动驾驶 · " + (isCoarse ? "方向键" : "WASD") + " 控制小船");
  };

  InfoScene.isExploring = function () { return !!boat && boat.mode !== "auto"; };
  InfoScene.isTouch = function () { return isCoarse; };

  /* 课堂入口标签上的副标题（学习进度、积分） */
  InfoScene.setClassroomHint = function (text) {
    const sub = boat && boat.tagEl && boat.tagEl.querySelector(".sub");
    if (sub) sub.textContent = text;
  };

  /* 自检用：场景里会动态增减的对象数量（长时间运行后应保持不变） */
  InfoScene.setView = function (id, radius, phi, snap) {
    const it = islands.find(v => v.cfg.id === id);
    if (!it) return false;
    desTarget.set(it.group.position.x, it.ai ? 3.4 : 1.1, it.group.position.z);
    desRadius = radius;
    desPhi = phi || .72;
    lastInteract = performance.now() + 600000;
    if (snap) { theta = desTheta; phi = desPhi; radius = desRadius; target.copy(desTarget); }
    if (window.__pbrDiag) window.__pbrDiag.holdCamera = true;
    return true;
  };

  InfoScene.view = function () { return { radius, desRadius, theta, phi, target: target.toArray(), camera: camera.position.toArray() }; };

  InfoScene.debug = function (id) {
    if (!window.__pbrDiag) return null;
    const out = { islands: [], materials: [] };
    window.__pbrDiag.islands?.forEach(it => {
      let meshes = 0, instances = 0, triangles = 0;
      it.group.traverse(o => {
        if (!o.isMesh) return;
        meshes++;
        const pos = o.geometry?.attributes?.position;
        const tris = (o.geometry?.index?.count || pos?.count || 0) / 3;
        triangles += tris * (o.isInstancedMesh ? o.count : 1);
        if (o.isInstancedMesh) instances += o.count;
      });
      out.islands.push({ id: it.id, x: it.cfg.x, z: it.cfg.z, r: it.cfg.r, meshes, instances, triangles: Math.round(triangles), visible: it.group.visible });
    });
    if (id) {
      const it = window.__pbrDiag.islands.find(v => v.id === id);
      if (it) {
        it.group.traverse(o => {
          if (!o.isMesh) return;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          mats.forEach(m => out.materials.push({ object: o.name, name: m.name, color: m.color?.getHexString(), metalness: m.metalness, roughness: m.roughness, map: !!m.map, transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest, side: m.side, visible: o.visible, count: o.count || 1 }));
        });
      }
    }
    out.renderer = renderer ? { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures } : null;
    return out;
  };

  InfoScene.stats = function () {
    if (!scene) return null;
    let nodes = 0;
    scene.traverse(() => { nodes++; });
    let pbrInstances = 0;
    scene.traverse(o => { if (o.isInstancedMesh) pbrInstances += o.count; });
    return { nodes, ripples: ripples.length, birds: birds.length, fishes: fishes.length, fishReady: fishes.filter(f => f.ready).length, clouds: clouds.length, floaters: floaters.length, islands: islands.length, pbrInstances, pbrModels: Object.keys(pbrModels).length };
  };

  /* 实时数据到达后热更新：换掉要闻、刷新各岛条数 */
  InfoScene.setNews = function (news, counts) {
    newsItems.length = 0;
    (news || []).forEach(n => newsItems.push(n));
    islands.forEach(it => {
      const c = counts && counts[it.cfg.id];
      if (typeof c !== "number") return;
      it.cfg.count = c;
      const ct = it.labelEl.querySelector(".ct");
      if (ct) ct.textContent = c + " 条";
      const pc = it.probeEl && it.probeEl.querySelector(".probe-count");
      if (pc) pc.textContent = c + " 条";
    });
    birds.forEach((b, i) => {
      const item = pickWildlifeNews(i);
      updateWildlifeTag(b, item);
      b.tag._setItem(item);
    });
    fishes.forEach((f, i) => {
      const item = pickWildlifeNews(i + 5);
      updateWildlifeTag(f, item);
      f.tag._setItem(item);
    });
    if (activeProbe) fillProbe(activeProbe);
  };

  /* ---------- 水下鱼群：每群一个 InstancedMesh ---------- */
  function mergeGeos(parts) {
    const pos = [], nor = [], idx = [];
    let off = 0;
    parts.forEach(g => {
      const p = g.attributes.position.array, n = g.attributes.normal.array;
      const i = g.index ? g.index.array : null;
      for (let k = 0; k < p.length; k++) pos.push(p[k]);
      for (let k = 0; k < n.length; k++) nor.push(n[k]);
      if (i) for (let k = 0; k < i.length; k++) idx.push(i[k] + off);
      else for (let k = 0; k < p.length / 3; k++) idx.push(k + off);
      off += p.length / 3;
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  }

  /* 模型缺失时的兜底鱼形 */
  function makeFishGeometry() {
    const body = new THREE.SphereGeometry(.42, 10, 8).scale(.82, .78, 1.05);
    const tail = new THREE.ConeGeometry(.34, .42, 3).rotateX(-Math.PI / 2).translate(0, .02, -.62);
    const fin = new THREE.ConeGeometry(.14, .3, 4).translate(0, .38, .02);
    const g = mergeGeos([body, tail, fin]);
    return tint(g, "#FFB347");
  }

  /* 鱼群：整体沿开阔水域巡游（缓慢摆动航向、绕开岛屿），队尾沿真实走过的轨迹跟随 */
  const SCHOOLS = [
    { model: "clownfish", start: [0, 17], heading: 1.4, count: 14, speed: 1.25 },
    { model: "yellowtang", start: [17, 3], heading: -.2, count: 12, speed: 1.15 },
    { model: "bluetang", start: [17, -3], heading: .2, count: 12, speed: 1.3 },
    { model: "koi", start: [0, -17], heading: -1.5, count: 10, speed: 1.05 },
    { model: "moorish", start: [-17, -3], heading: 3.0, count: 10, speed: 1.2 },
    { model: "royalgramma", start: [-17, 3], heading: -3.0, count: 10, speed: 1.1 },
  ];

  /* 鱼群上的专业标签：专业名 + 评分；鼠标悬停或开船靠近时展开最新点评 */
  function fillSchoolTag(school) {
    const m = school.major;
    if (!m) { school.tagEl.style.display = "none"; return; }
    school.tagEl.style.display = "";
    school.tagEl.style.setProperty("--m", m.color);
    school.tagEl.dataset.major = m.id;
    school.tagEl.setAttribute("aria-label", m.name + " 点评");
    const rt = m.count
      ? `<span class="rt">★ ${Number(m.avg).toFixed(1)} · ${m.count} 条</span>`
      : `<span class="rt none">还没有点评</span>`;
    const snippet = m.count ? "最新：" + escapeHtml(m.snippet || "") : "来写第一条点评";
    school.tagEl.innerHTML = `<span class="dot"></span><span class="nm">${escapeHtml(m.name)}</span>${rt}<span class="snippet">${snippet}</span>`;
  }

  /* 点评数据变化后热更新鱼群标签：[{ id, name, color, count, avg, snippet }] */
  InfoScene.setCounts = function (counts) {
    if (!counts) return;
    islands.forEach(it => {
      const count = counts[it.cfg.id];
      if (typeof count !== "number") return;
      const el = it.labelEl.querySelector(".ct");
      if (el) el.textContent = `${count} 条`;
      it.cfg.count = count;
    });
  };

  InfoScene.setMajors = function (list) {
    majorList = list || [];
    fishSchools.forEach((school, i) => { school.major = majorList[i] || null; fillSchoolTag(school); });
    measureLabels();   // 标签文字变了，宽度要重新量
  };

  function buildFishSchools() {
    const fallback = makeFishGeometry();
    buildNavGraph();
    SCHOOLS.forEach((cfg, s) => {
      const geo = models[cfg.model] ? models[cfg.model].geo : fallback;
      const count = isCoarse ? Math.ceil(cfg.count * .6) : cfg.count;
      const mesh = new THREE.InstancedMesh(geo, fishMat, count);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.renderOrder = 1;   // 在水面之后绘制，呈现「透过水面看到鱼」的效果
      scene.add(mesh);
      const node = nearestNode(cfg.start[0], cfg.start[1]);
      /* 每群鱼承载一个专业方向：鱼头上方跟一个可点的标签 */
      const major = majorList[s] || null;
      const tagEl = document.createElement("button");
      tagEl.type = "button";
      tagEl.className = "school-tag";
      wildlifeLayer.appendChild(tagEl);
      const school = { mesh, x: cfg.start[0], z: cfg.start[1], heading: cfg.heading, phase: s * 1.8, count, speed: cfg.speed, dist: 0, trail: [], node, target: node, recent: [], seed: s * 7919 + 13, stuck: 0, major, tagEl };
      tagEl.addEventListener("click", e => { e.stopPropagation(); if (school.major && onMajorCb) onMajorCb(school.major.id); });
      fillSchoolTag(school);
      fishSchools.push(school);
    });
  }

  /* 巡游路网：在开阔水域自动撒点，只保留「连线不被岛屿挡住」的路点，鱼群沿路网随机游走，
     所以不会游进岛里，也不会被几座岛夹着原地打转 */
  const NAV_CLEAR = 1.2;
  const navNodes = [];
  /* 线段到圆心的距离减去半径 */
  function segGap(ax, az, bx, bz, c) {
    const vx = bx - ax, vz = bz - az;
    const k = Math.max(0, Math.min(1, ((c.x - ax) * vx + (c.z - az) * vz) / (vx * vx + vz * vz || 1)));
    return Math.hypot(ax + vx * k - c.x, az + vz * k - c.z) - c.r;
  }
  function buildNavGraph() {
    for (let x = -30; x <= 30; x += 3) {
      for (let z = -30; z <= 30; z += 3) {
        if (Math.hypot(x, z) > 29.5) continue;
        if (reefs.every(c => Math.hypot(x - c.x, z - c.z) - c.r >= NAV_CLEAR + .4)) navNodes.push({ x, z, links: [] });
      }
    }
    for (let i = 0; i < navNodes.length; i++) {
      for (let j = i + 1; j < navNodes.length; j++) {
        const a = navNodes[i], b = navNodes[j];
        if (Math.hypot(a.x - b.x, a.z - b.z) > 9.5 || reefs.some(c => segGap(a.x, a.z, b.x, b.z, c) < NAV_CLEAR)) continue;
        a.links.push(j); b.links.push(i);
      }
    }
    /* 反复去掉只有一条连线的路点（死胡同），鱼群不会游进去打转 */
    for (let changed = true; changed;) {
      changed = false;
      navNodes.forEach((n, i) => {
        if (n.links.length !== 1) return;
        const only = n.links[0];
        navNodes[only].links = navNodes[only].links.filter(l => l !== i);
        n.links = [];
        changed = true;
      });
    }
    /* 只留下彼此连通的路点 */
    const start = navNodes.findIndex(n => n.links.length);
    const keep = new Set([start]), queue = [start];
    while (queue.length) navNodes[queue.pop()].links.forEach(i => { if (!keep.has(i)) { keep.add(i); queue.push(i); } });
    const order = [...keep].sort((a, b) => a - b), map = new Map(order.map((old, n) => [old, n]));
    const kept = order.map(i => ({ x: navNodes[i].x, z: navNodes[i].z, links: navNodes[i].links.map(l => map.get(l)) }));
    navNodes.length = 0;
    kept.forEach(n => navNodes.push(n));
  }
  /* 随机挑下一个路点：从当前位置能直线到达、且最近没走过的路点里挑；
     优先选前方 60° 以内、走得远的（转向小、路线长）；实在没有再放宽到不掉头，最后才走相邻路点 */
  function pickTarget(school, from) {
    const node = navNodes[from];
    const hx = Math.sin(school.heading), hz = Math.cos(school.heading);
    const pick = (minAlong, square) => {
      const pool = [];
      navNodes.forEach((n, i) => {
        if (i === from || school.recent.includes(i)) return;
        const dist = Math.hypot(n.x - school.x, n.z - school.z);
        if (dist < 4 || dist > 24 || reefs.some(c => segGap(school.x, school.z, n.x, n.z, c) < NAV_CLEAR - .3)) return;
        const along = (hx * (n.x - school.x) + hz * (n.z - school.z)) / dist;
        if (along < minAlong) return;
        const w = square ? Math.max(1, Math.round(dist * dist * along * along / 4)) : 1;
        for (let k = 0; k < w; k++) pool.push(i);
      });
      return pool;
    };
    const pool = pick(.5, true).length ? pick(.5, true) : pick(-.2, false).length ? pick(-.2, false) : node.links.slice();
    school.seed = (school.seed * 1664525 + 1013904223) >>> 0;
    return pool[school.seed % pool.length];
  }
  /* 从当前位置能直线到达的最近路点（看不到任何路点时退而求其次取最近的） */
  function nearestNode(x, z) {
    let best = -1, bestD = Infinity, any = 0, anyD = Infinity;
    navNodes.forEach((n, i) => {
      const d = Math.hypot(n.x - x, n.z - z);
      if (d < anyD) { anyD = d; any = i; }
      if (d < bestD && reefs.every(c => segGap(x, z, n.x, n.z, c) >= 1)) { bestD = d; best = i; }
    });
    return best < 0 ? any : best;
  }

  /* 轨迹上距队首 lag 处的位置与前进方向 */
  const _ahead = { x: 0, z: 0, h: 0 }, _behind = { x: 0, z: 0, h: 0 };
  function trailPoint(school, lag, out) {
    const D = school.dist - lag, tr = school.trail;
    if (tr.length < 2 || D <= tr[tr.length - 1].d) {
      out.x = school.x - Math.sin(school.heading) * lag;
      out.z = school.z - Math.cos(school.heading) * lag;
      return out;
    }
    for (let k = 0; k < tr.length - 1; k++) {
      const a = tr[k], b = tr[k + 1];
      if (D <= a.d && D >= b.d) {
        const f = a.d === b.d ? 0 : (a.d - D) / (a.d - b.d);
        out.x = a.x + (b.x - a.x) * f;
        out.z = a.z + (b.z - a.z) * f;
        return out;
      }
    }
    out.x = tr[0].x; out.z = tr[0].z;
    return out;
  }

  function updateFishSchools(t, dt) {
    const dummy = new THREE.Object3D();
    fishSchools.forEach(school => {
      /* 队首：朝当前路点游，带一点左右摆动；到了路点就随机挑下一个 */
      let node = navNodes[school.target];
      let remain = Math.hypot(node.x - school.x, node.z - school.z);
      /* 到路点 1.6 以内才算到达（大于两倍转弯半径，不会绕着路点转圈）；到了就随机挑下一个 */
      if (remain < 1.6) {
        school.recent.push(school.node);
        if (school.recent.length > 5) school.recent.shift();
        school.node = school.target;
        school.target = pickTarget(school, school.node);
        node = navNodes[school.target];
        remain = Math.hypot(node.x - school.x, node.z - school.z);
      }
      const want = Math.atan2(node.x - school.x, node.z - school.z) + Math.sin(t * .45 + school.phase) * .2 * Math.min(1, remain / 6);
      const diff = Math.atan2(Math.sin(want - school.heading), Math.cos(want - school.heading));
      school.heading += Math.max(-1.8, Math.min(1.8, diff * 2.4)) * dt;
      const step = school.speed * dt * (reducedMotion ? .3 : 1);
      const bx = school.x, bz = school.z;
      school.x += Math.sin(school.heading) * step;
      school.z += Math.cos(school.heading) * step;
      school.dist += step;
      /* 兜底：无论如何队首都不进入岛屿 */
      reefs.forEach(c => {
        const dx = school.x - c.x, dz = school.z - c.z, d = Math.hypot(dx, dz), min = c.r + .8;
        if (d < min && d > .001) { school.x = c.x + dx / d * min; school.z = c.z + dz / d * min; }
      });
      /* 万一被挡住走不动：改去最近的路点 */
      if (Math.hypot(school.x - bx, school.z - bz) < step * .3) {
        school.stuck += dt;
        if (school.stuck > .6) { school.node = school.target = nearestNode(school.x, school.z); school.recent.length = 0; school.stuck = 0; }
      } else school.stuck = 0;
      const head = school.trail[0];
      if (!head || school.dist - head.d >= .25) {
        school.trail.unshift({ x: school.x, z: school.z, d: school.dist });
        if (school.trail.length > 48) school.trail.pop();
      }

      const span = 2.2 + school.count * .16;
      for (let i = 0; i < school.count; i++) {
        const lag = .4 + (i / school.count) * span;
        trailPoint(school, Math.max(0, lag - .5), _ahead);
        trailPoint(school, lag + .5, _behind);
        const h = Math.atan2(_ahead.x - _behind.x, _ahead.z - _behind.z);
        trailPoint(school, lag, _behind);
        const side = ((i * 7) % 5 - 2) * .36 + Math.sin(t * .6 + i * 1.7) * .18;
        let px = _behind.x + Math.cos(h) * side, pz = _behind.z - Math.sin(h) * side;
        reefs.forEach(c => {
          const dx = px - c.x, dz = pz - c.z, d = Math.hypot(dx, dz), min = c.r + .5;
          if (d < min && d > .001) { px = c.x + dx / d * min; pz = c.z + dz / d * min; }
        });
        dummy.position.set(px, -.42 - (i % 4) * .09 + Math.sin(t * 1.4 + i) * .06, pz);
        /* 模型头朝 +Z：朝向取轨迹切线方向，再叠加摆尾 */
        dummy.rotation.set(0, h + Math.sin(t * 5 + i * 1.3) * .16, 0);
        dummy.scale.setScalar(.82 + (i % 3) * .13);
        dummy.updateMatrix();
        school.mesh.setMatrixAt(i, dummy.matrix);
      }
      school.mesh.instanceMatrix.needsUpdate = true;
    });
  }

  /* ---------- 海鸟与跃鱼：让要闻成为场景事件 ---------- */
  function updateWildlifeTag(entry, item) {
    entry.item = item;
    const color = item.color || "#5B8DEF";
    entry.tag.style.setProperty("--m", color);
    const text = entry.tag.querySelector(".news-text");
    if (text) text.textContent = item.title;
    entry.tag.title = `${item.title} · 点击查看这条信息`;
  }

  function pickWildlifeNews(index) {
    if (!newsItems.length) return { title: "今天也有新的发现", module: "ai-models", color: "#5B8DEF" };
    /* 优先热点与 AI 主岛，保证飞鸟/跃鱼传递的是当前值得看的信息 */
    const hot = newsItems.filter(n => n.hot || n.level === "high");
    const pool = hot.length && index % 3 !== 2 ? hot : newsItems;
    return pool[(index * 7 + 3) % pool.length];
  }

  function makeWildlifeTag(item, kind) {
    const el = document.createElement("button");
    el.type = "button";
    el.className = `wildlife-tag ${kind === "fish" ? "fish-tag" : ""}`;
    el.style.setProperty("--m", item.color || "#5B8DEF");
    el.innerHTML = `<span class="creature">${kind === "fish"
      ? '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 12c4-5 9-5 14 0-5 5-10 5-14 0Z"/><path d="m17 12 4-4v8l-4-4Z"/><circle cx="8" cy="10.5" r=".7" fill="currentColor"/></svg>'
      : '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 15c4-6 7-6 9 0 2-6 5-6 9 0"/></svg>'}</span><span class="news-text">${escapeHtml(item.title)}</span>`;
    el.title = `${item.title} · 点击查看这条信息`;
    let entryItem = item;
    el.addEventListener("click", e => {
      e.stopPropagation();
      /* 实时刷新会通过 _setItem 换稿；必须读当前值，不能捕获创建时的旧 item */
      if (onNewsCb) onNewsCb(entryItem);
      else if (onSelectCb) selectIsland(entryItem.module);
    });
    el._setItem = next => { entryItem = next; };
    wildlifeLayer.appendChild(el);
    return el;
  }

  /* 海鸟：头 + 喙 + 尾 + 双段翅膀，能真正扇动 */
  function makeWing(side, bodyMat, tipMat) {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * .12, .05, .06);
    const inner = new THREE.Mesh(new THREE.BoxGeometry(.6, .045, .3), bodyMat);
    inner.position.x = side * .31;
    shoulder.add(inner);
    const elbow = new THREE.Group();
    elbow.position.x = side * .6;
    const outer = new THREE.Mesh(new THREE.BoxGeometry(.52, .038, .2), tipMat);
    outer.position.x = side * .26;
    elbow.add(outer);
    shoulder.add(elbow);
    return { shoulder, elbow, side };
  }

  function makeBird(i) {
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: i === 1 ? 0xEAF4FF : 0xFFFDF6, roughness: .74 });
    const tipMat = new THREE.MeshStandardMaterial({ color: i === 2 ? 0x8FB3C9 : 0xBFD3DE, roughness: .66 });
    const body = new THREE.Mesh(new THREE.SphereGeometry(.22, 10, 8), bodyMat);
    body.scale.set(1, .8, 1.85); g.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(.135, 9, 7), bodyMat);
    head.position.set(0, .06, .42); g.add(head);
    const beak = new THREE.Mesh(new THREE.ConeGeometry(.048, .17, 5), new THREE.MeshStandardMaterial({ color: 0xEFA94E, roughness: .55 }));
    beak.rotation.x = Math.PI / 2; beak.position.set(0, .035, .55); g.add(beak);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(.16, .3, 3), tipMat);
    tail.rotation.x = -Math.PI / 2; tail.scale.set(1, .35, 1); tail.position.set(0, .02, -.45); g.add(tail);
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x24383C });
    [-1, 1].forEach(s => {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(.03, 6, 5), eyeMat);
      eye.position.set(s * .075, .09, .48); g.add(eye);
    });
    const left = makeWing(-1, bodyMat, tipMat);
    const right = makeWing(1, bodyMat, tipMat);
    g.add(left.shoulder, right.shoulder);
    g.scale.setScalar(1.35);
    return { group: g, left, right };
  }

  /* 跃水：两只海豚 + 两条小鱼，各自带一条要闻 */
  const JUMPERS = [
    { model: "dolphin", school: 0, period: 9.5, arc: 3.1, dist: 6, scale: 1 },
    { model: "goldfish", school: 1, period: 7.5, arc: 2.2, dist: 3, scale: 1.5 },
    { model: "dolphin", school: 2, period: 11, arc: 3.1, dist: 6, scale: .9 },
    { model: "butterflyfish", school: 3, period: 8.2, arc: 2.2, dist: 3, scale: 1.5 },
  ];

  function buildWildlife() {
    for (let i = 0; i < 5; i++) {
      const bird = makeBird(i);
      scene.add(bird.group);
      const item = pickWildlifeNews(i);
      const tag = makeWildlifeTag(item, "bird");
      birds.push({ ...bird, offset: i * .21, speed: .024 + i * .004, item, tag, cycle: -1, lift: i % 2 ? 1.6 : 0 });
    }

    JUMPERS.forEach((cfg, i) => {
      /* 即使 30 秒放行时模型还没到，也先保留鱼群记录和信息标签；
         模型承诺 resolve 后补挂实体，避免慢网用户整场少 3 条鱼和标签。 */
      const g = new THREE.Group();
      g.scale.setScalar(cfg.scale);
      g.visible = false;
      scene.add(g);
      const item = pickWildlifeNews(i + 5);
      const tag = makeWildlifeTag(item, "fish");
      const fish = { group: g, ready: false, school: cfg.school, x: 0, z: 0, period: cfg.period, arc: cfg.arc, dist: cfg.dist, offset: i * 2.7, item, tag, wasJump: false, heading: 0 };
      const attachModel = () => {
        if (fish.ready) return true;
        const baked = spawnModel(cfg.model);
        if (!baked.children.length) return false;
        g.add(baked);
        fish.ready = true;
        return true;
      };
      fish.ready = attachModel();
      if (!fish.ready && modelJobs[cfg.model]) {
        modelJobs[cfg.model].then(() => attachModel()).catch(() => {});
      }
      fishes.push(fish);
    });
  }

  /* 跃水路径上若有岛屿、码头、礁石或小船，就跳过这一次，避免跃出时从它们身上穿过 */
  function jumpClear(x, z, heading, dist) {
    const hx = Math.sin(heading) * dist * .5, hz = Math.cos(heading) * dist * .5;
    for (const c of colliders) {
      const k = Math.max(-1, Math.min(1, ((c.x - x) * hx + (c.z - z) * hz) / (hx * hx + hz * hz)));
      if (Math.hypot(x + hx * k - c.x, z + hz * k - c.z) < c.r + 1.4) return false;
    }
    return !boat || Math.hypot(boat.group.position.x - x, boat.group.position.z - z) > dist * .5 + 2.2;
  }

  function updateWildlife(dt, t) {
    birds.forEach((b, i) => {
      const p = (t * b.speed * (reducedMotion ? .12 : 1) + b.offset) % 1;
      const x = -47 + p * 94;
      const z = -12 + Math.sin(p * Math.PI * 2 + i) * 13;
      const y = 11 + i * 1.3 + Math.sin(p * Math.PI) * 2.8 + b.lift;
      b.group.position.set(x, y, z);
      b.group.rotation.y = Math.atan2(94, Math.cos(p * Math.PI * 2 + i) * 13 * Math.PI * 2);
      b.group.rotation.z = Math.sin(t * .9 + i) * .12;
      const flap = reducedMotion ? .12 : Math.sin(t * 9 + i * 1.7) * .82;
      b.left.shoulder.rotation.z = -flap;
      b.right.shoulder.rotation.z = flap;
      b.left.elbow.rotation.z = -Math.max(0, flap) * .55 - .08;
      b.right.elbow.rotation.z = Math.max(0, flap) * .55 + .08;
      const show = p > .38 && p < .56;
      placeTag(b.tag, b.group.position, show, 1.5);
      const cycle = Math.floor(t * b.speed + b.offset);
      if (show && cycle !== b.cycle) { b.cycle = cycle; onStatusCb("海鸟捎来 · " + b.item.title); }
    });

    fishes.forEach(f => {
      /* 跃水点跟着所在鱼群走：从鱼群当前位置沿其航向跃出 */
      const school = fishSchools[f.school];
      if (school) { f.x = school.x; f.z = school.z; f.heading = school.heading; }
      const raw = t + f.offset;
      const p = (raw % f.period) / f.period;
      const jumping = f.ready && p < .22 && !reducedMotion && jumpClear(f.x, f.z, f.heading, f.dist);
      f.group.visible = jumping;
      if (jumping) {
        const j = p / .22;
        const dirX = Math.sin(f.heading), dirZ = Math.cos(f.heading);
        f.group.position.set(f.x + (j - .5) * f.dist * dirX, -.5 + Math.sin(j * Math.PI) * f.arc, f.z + (j - .5) * f.dist * dirZ);
        f.group.rotation.set(-Math.cos(j * Math.PI) * .95, f.heading, 0, "YXZ");
        placeTag(f.tag, f.group.position, j > .15 && j < .86, 1.0);
        if (j < .12 && !f.wasJump) createRipple(f.x - dirX * f.dist * .5, f.z - dirZ * f.dist * .5, 3.3, 1.8);
      } else {
        placeTag(f.tag, f.group.position, false, 0);
      }
      if (f.wasJump && !jumping) {
        createRipple(f.x + Math.sin(f.heading) * f.dist * .5, f.z + Math.cos(f.heading) * f.dist * .5, 4.2, 2.1);
        onStatusCb("游鱼跃出 · " + f.item.title);
      }
      f.wasJump = jumping;
    });
  }

  function placeTag(el, worldPos, show, lift) {
    if (!show) { el.classList.remove("visible"); return; }
    const v = worldPos.clone(); v.y += lift; v.project(camera);
    const x = (v.x * .5 + .5) * innerWidth;
    const y = (-v.y * .5 + .5) * innerHeight;
    const visible = v.z < 1 && v.z > -1 && Math.abs(v.x) < .92 && y > 100 && y < innerHeight - 16;
    el.classList.toggle("visible", visible);
    if (visible) {
      el.style.left = x + "px";
      el.style.top = y + "px";
    }
  }

  /* ---------- 鲸鱼、鲨鱼、远帆 ---------- */
  const spout = { particles: [], timer: 0 };

  function buildSeaLife() {
    const whale = spawnModel("whale");
    if (whale.children.length) {
      scene.add(whale);
      seaLife.whale = { group: whale, angle: 2.4, radius: 43, period: 120, offset: 12 };
    }
    const shark = spawnModel("shark");
    if (shark.children.length) {
      scene.add(shark);
      seaLife.shark = { group: shark, angle: .8, radius: 37, period: 85 };   // 巡游圈在鱼群活动范围之外
    }
    const ship = spawnModel("sailship");
    if (ship.children.length) {
      scene.add(ship);
      const collider = { x: 0, z: 0, r: 3.4 };
      colliders.push(collider);
      seaLife.ship = { group: ship, angle: 4.1, radius: 50, period: 280, collider };
    }
    const drop = new THREE.SphereGeometry(.1, 6, 5);
    for (let i = 0; i < 26; i++) {
      const mesh = new THREE.Mesh(drop, new THREE.MeshBasicMaterial({ color: 0xFFFFFF, transparent: true, opacity: 0, depthWrite: false }));
      mesh.visible = false;
      scene.add(mesh);
      spout.particles.push({ mesh, vx: 0, vy: 0, vz: 0, life: 0 });
    }
  }

  function emitSpout(x, y, z) {
    const p = spout.particles.find(q => q.life <= 0);
    if (!p) return;
    const a = Math.random() * 6.283, s = .25 + Math.random() * .5;
    p.mesh.position.set(x, y, z);
    p.vx = Math.cos(a) * s; p.vz = Math.sin(a) * s; p.vy = 3.4 + Math.random() * 1.6;
    p.life = 1.1;
    p.mesh.visible = true;
  }

  function updateSpout(dt) {
    spout.particles.forEach(p => {
      if (p.life <= 0) return;
      p.life -= dt;
      p.vy -= 6.5 * dt;
      p.mesh.position.x += p.vx * dt; p.mesh.position.y += p.vy * dt; p.mesh.position.z += p.vz * dt;
      p.mesh.material.opacity = Math.max(0, Math.min(1, p.life * 1.6));
      p.mesh.scale.setScalar(1 + (1.1 - p.life) * 1.4);
      if (p.life <= 0 || p.mesh.position.y < 0) { p.life = 0; p.mesh.visible = false; }
    });
  }

  function updateSeaLife(dt, t) {
    const pace = reducedMotion ? .15 : 1;
    const w = seaLife.whale;
    if (w) {
      w.angle += dt * pace * Math.PI * 2 / w.period;
      const x = Math.cos(w.angle) * w.radius, z = Math.sin(w.angle) * w.radius;
      const c = (t + w.offset) % 30;
      const up = THREE.MathUtils.smoothstep(c, 0, 3) * (1 - THREE.MathUtils.smoothstep(c, 10, 14));
      w.group.position.set(x, -1.75 + up * 1.15, z);
      w.group.rotation.y = Math.atan2(-Math.sin(w.angle), Math.cos(w.angle));
      w.group.rotation.z = Math.sin(t * .7) * .04;
      if (c > 3.2 && c < 6.5 && !reducedMotion) {
        spout.timer -= dt;
        if (spout.timer <= 0) {
          const h = w.group.rotation.y;
          emitSpout(x + Math.sin(h) * 1.9, w.group.position.y + .8, z + Math.cos(h) * 1.9);
          spout.timer = .07;
        }
      }
    }
    const s = seaLife.shark;
    if (s) {
      s.angle += dt * pace * Math.PI * 2 / s.period;
      s.group.position.set(Math.cos(s.angle) * s.radius, -.62 + Math.sin(t * .8) * .05, Math.sin(s.angle) * s.radius);
      s.group.rotation.y = Math.atan2(-Math.sin(s.angle), Math.cos(s.angle)) + Math.sin(t * 1.7) * .07;
    }
    const ship = seaLife.ship;
    if (ship) {
      ship.angle += dt * pace * Math.PI * 2 / ship.period;
      const x = Math.cos(ship.angle) * ship.radius, z = Math.sin(ship.angle) * ship.radius;
      ship.group.position.set(x, -.1 + waterHeight(x, z, t) * .3, z);
      ship.group.rotation.y = Math.atan2(-Math.sin(ship.angle), Math.cos(ship.angle));
      ship.group.rotation.z = Math.sin(t * .9) * .025;
      ship.collider.x = x; ship.collider.z = z;
    }
    updateSpout(dt);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  }

  /* ---------- 相机与信息岛交互 ---------- */
  function updateCamera(dt) {
    if (window.__pbrDiag?.holdCamera) {
      theta = desTheta; phi = desPhi; radius = desRadius; target.copy(desTarget);
      camera.position.set(
        target.x + radius * Math.sin(phi) * Math.sin(theta),
        target.y + radius * Math.cos(phi),
        target.z + radius * Math.sin(phi) * Math.cos(theta)
      );
      camera.lookAt(target);
      return;
    }
    if (boat?.mode === "auto" && !reducedMotion && performance.now() - lastInteract > 2600) desTheta += dt * .035;
    const k = Math.min(1, dt * 3.6);
    theta += (desTheta - theta) * k; phi += (desPhi - phi) * k; radius += (desRadius - radius) * k;
    target.lerp(desTarget, k);
    phi = Math.max(.3, Math.min(1.38, phi)); radius = Math.max(10, Math.min(90, radius));
    camera.position.set(
      target.x + radius * Math.sin(phi) * Math.sin(theta),
      target.y + radius * Math.cos(phi),
      target.z + radius * Math.sin(phi) * Math.cos(theta)
    );
    camera.lookAt(target);
  }

  /* 标签投影：贴近屏幕边缘时不被裁掉；互相重叠时由远及近依次向上让开（带缓动，不跳动） */
  const _lv = new THREE.Vector3();
  const _order = [];
  /* 本帧已经占位的标签（岛屿标签 + 随场景移动的标签），对象池复用，不每帧新建 */
  const _boxes = [];
  let _boxCount = 0;
  function claimBox(cx, cy, w, h) {
    let b = _boxes[_boxCount];
    if (!b) { b = {}; _boxes[_boxCount] = b; }
    b.cx = cx; b.cy = cy; b.w = w; b.h = h;
    _boxCount++;
  }
  function hitBox(cx, cy, w, h) {
    for (let i = 0; i < _boxCount; i++) {
      const o = _boxes[i];
      if (Math.abs(o.cx - cx) < (o.w + w) / 2 + 6 && Math.abs(o.cy - cy) < (o.h + h) / 2 + 4) return o;
    }
    return null;
  }
  function measureLabels() {
    islands.forEach(it => {
      const w = it.labelEl.offsetWidth, h = it.labelEl.offsetHeight;
      if (w > 0 && h > 0) { it.labelW = w; it.labelH = h; }
    });
    moveTags.forEach(f => {
      const w = f.el.offsetWidth, h = f.el.offsetHeight;
      if (w > 0 && h > 0) { f.w = w; f.h = h; }
    });
  }
  function updateLabels() {
    const W = innerWidth, H = innerHeight;
    _order.length = 0;
    _boxCount = 0;
    for (const it of islands) {
      _lv.set(it.group.position.x, it.group.userData.labelY, it.group.position.z).project(camera);
      it._sx = (_lv.x * .5 + .5) * W;
      it._sy = (-_lv.y * .5 + .5) * H;
      it._vis = _lv.z < 1 && _lv.z > -1 && Math.abs(_lv.x) < 1.05 && Math.abs(_lv.y) < 1.05;
      it._placed = false;
      if (it._vis) _order.push(it);
    }
    _order.sort((a, b) => b._sy - a._sy);   // 屏幕下方（离镜头近）的先占位
    for (const it of _order) {
      const hw = it.labelW / 2 + 4;
      const x = Math.max(hw, Math.min(W - hw, it._sx));
      let y = Math.max(it.labelH / 2 + 4, it._sy);
      for (let k = 0; k < 4; k++) {
        let hit = null;
        for (const o of _order) {
          if (!o._placed) continue;
          if (Math.abs(o._px - x) < (o.labelW + it.labelW) / 2 + 6 && Math.abs(o._py - y) < (o.labelH + it.labelH) / 2 + 4) { hit = o; break; }
        }
        if (!hit) break;
        y = hit._py - (hit.labelH + it.labelH) / 2 - 5;
      }
      it._px = x; it._py = y; it._placed = true;
      claimBox(x, y, it.labelW, it.labelH);
      if (!it._wasVis || it._ly === undefined) it._ly = y; else it._ly += (y - it._ly) * .2;
      it._wasVis = true;
      it.labelEl.style.left = x + "px";
      it.labelEl.style.top = it._ly + "px";
    }
    for (const it of islands) {
      if (!it._vis) it._wasVis = false;
      it.labelEl.style.display = it._vis ? "flex" : "none";
    }
    updateMoveTags();
  }

  /* 随场景移动的标签（小船上的课堂入口、鱼群上的专业标签）：以锚点为底边向上展开，
     压到岛屿标签或彼此重叠时依次向上让开（带缓动，不跳动） */
  const moveTags = [];
  function registerMoveTags() {
    if (boat) moveTags.push({ el: boat.tagEl, lift: 2.6, at: out => out.copy(boat.group.position), w: 150, h: 32, ly: undefined });
    fishSchools.forEach(s => moveTags.push({ el: s.tagEl, lift: .9, at: out => out.set(s.x, .2, s.z), w: 150, h: 28, ly: undefined, school: s }));
  }
  function updateMoveTags() {
    const W = innerWidth, H = innerHeight;
    /* 开船时专业标签会展开最新点评，宽度变了：每帧重新量一下（总览时内容不变，只在更新后量一次） */
    const near = !!boat && boat.mode !== "auto";
    moveTags.forEach(f => {
      /* 总览时只突出中央 AI 岛和课堂船，专业点评标签退为小圆点，避免六个标签盖住地图 */
      if (f.school) {
        const focused = near || f.el.matches(":hover");
        f.el.classList.toggle("compact", !focused);
        if (!focused) { f.w = 19; f.h = 19; }
        else { const w = f.el.offsetWidth; if (w > 0) f.w = w; const h = f.el.offsetHeight; if (h > 0) f.h = h; }
      } else if (near) { const w = f.el.offsetWidth; if (w > 0) f.w = w; }
      const v = f.at(_tagPos);
      v.y += f.lift; v.project(camera);
      const ax = (v.x * .5 + .5) * W, ay = (-v.y * .5 + .5) * H;
      const vis = v.z < 1 && v.z > -1 && Math.abs(v.x) < .92 && ay > 100 && ay < H - 16;
      f.el.classList.toggle("visible", vis);
      if (!vis) { f.ly = undefined; return; }
      const hw = f.w / 2 + 4;
      const cx = Math.max(hw, Math.min(W - hw, ax));
      let cy = ay - f.h * .75;   // 样式是 translate(-50%, -125%)：标签中心在锚点上方 0.75 个自身高度
      for (let k = 0; k < 5; k++) {
        const hit = hitBox(cx, cy, f.w, f.h);
        if (!hit) break;
        cy = hit.cy - (hit.h + f.h) / 2 - 5;
      }
      claimBox(cx, cy, f.w, f.h);
      if (f.ly === undefined) f.ly = cy; else f.ly += (cy - f.ly) * .2;
      f.el.style.left = cx + "px";
      f.el.style.top = (f.ly + f.h * .75) + "px";
    });
  }

  function setHover(id) {
    if (hoveredId === id) return;
    hoveredId = id;
    islands.forEach(it => it.labelEl.classList.toggle("active", it.cfg.id === id));
    renderer.domElement.style.cursor = id ? "pointer" : "grab";
  }

  function castPick(x, y) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set((x - rect.left) / rect.width * 2 - 1, -(y - rect.top) / rect.height * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(pickProxies, false);
    return hits.length ? hits[0].object.userData.moduleId : null;
  }

  /* 触屏点按更宽容：没点中时再向四周偏移几像素重试 */
  function pickIsland(x, y) {
    const id = castPick(x, y);
    if (id || !isCoarse) return id;
    for (const [ox, oy] of [[14, 0], [-14, 0], [0, 14], [0, -14]]) {
      const near = castPick(x + ox, y + oy);
      if (near) return near;
    }
    return null;
  }

  function selectIsland(id) {
    const it = islands.find(i => i.cfg.id === id);
    if (!it || !onSelectCb) return;
    if (boat?.mode !== "auto") { boat.mode = "auto"; hideProbes(); }
    desTarget.set(it.group.position.x, it.ai ? 3.4 : it.group.userData.topY * .65, it.group.position.z);
    desRadius = it.ai ? 24 : 15; desPhi = it.ai ? .86 : .8; lastInteract = performance.now();
    document.getElementById("centerHint")?.classList.add("hide");
    onSelectCb(id);
  }

  InfoScene.resetView = function () {
    if (boat) { boat.mode = "auto"; hideProbes(); }
    desTarget.set(0, 1.2, 0); desRadius = innerWidth < 700 ? 88 : 64; desPhi = .96;
    lastInteract = performance.now();
    onStatusCb("海风正在捎来新消息");
  };
  InfoScene.flyTo = selectIsland;

  function bindEvents() {
    let dragging = false, moved = false, startX = 0, startY = 0, lastX = 0, lastY = 0;
    const canvas = renderer.domElement;
    canvas.style.cursor = "grab";
    const active = new Map();   // 多指跟踪：单指旋转，双指缩放
    let pinchStart = 0, pinchRadius = 0;
    const maxRadius = innerWidth < 700 ? 120 : 90;   // 竖屏手机允许拉得更远，好把外圈小岛一次看全
    const slop = isCoarse ? 12 : 5;

    window.addEventListener("pointerdown", e => {
      if (e.target.closest(".panel, .overlay-backdrop, .map-tools, .wildlife-tag, .boat-tag, .school-tag, .island-label, .sailing-help, .probe-card, .dpad")) return;
      active.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (active.size === 1) {
        dragging = true; moved = false;
        startX = lastX = e.clientX; startY = lastY = e.clientY;
        canvas.style.cursor = "grabbing";
      } else if (active.size === 2) {
        dragging = false;
        const p = [...active.values()];
        pinchStart = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
        pinchRadius = desRadius;
      }
    });

    window.addEventListener("pointermove", e => {
      if (active.has(e.pointerId)) active.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (active.size >= 2) {
        const p = [...active.values()];
        const d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
        if (pinchStart > 0 && d > 0) {
          desRadius = Math.max(10, Math.min(maxRadius, pinchRadius * (pinchStart / d)));
          lastInteract = performance.now();
        }
        return;
      }
      if (!isCoarse) setHover(pickIsland(e.clientX, e.clientY));
      if (!dragging) return;
      const dx = e.clientX - lastX, dy = e.clientY - lastY;
      lastX = e.clientX; lastY = e.clientY;
      if (Math.abs(e.clientX - startX) > slop || Math.abs(e.clientY - startY) > slop) moved = true;
      desTheta -= dx * .005; desPhi = Math.max(.3, Math.min(1.38, desPhi - dy * .005));
      lastInteract = performance.now();
    });

    const endPointer = e => {
      active.delete(e.pointerId);
      if (active.size < 2) pinchStart = 0;
      if (!dragging) return;
      dragging = false; canvas.style.cursor = "grab";
      if (!moved && e.type === "pointerup") { const id = pickIsland(e.clientX, e.clientY); if (id) selectIsland(id); }
    };
    window.addEventListener("pointerup", endPointer);
    window.addEventListener("pointercancel", endPointer);

    canvas.addEventListener("wheel", e => {
      e.preventDefault(); desRadius = Math.max(10, Math.min(maxRadius, desRadius * (e.deltaY > 0 ? 1.1 : .9)));
      lastInteract = performance.now();
    }, { passive: false });

    /* 触屏方向键：按住即驾驶，松开即停 */
    const dpad = document.getElementById("dpad");
    if (dpad) {
      dpad.querySelectorAll("[data-key]").forEach(btn => {
        const key = btn.dataset.key;
        const press = e => { e.preventDefault(); e.stopPropagation(); keys.add(key); InfoScene.enterManual(); };
        const release = e => { e.preventDefault(); keys.delete(key); };
        btn.addEventListener("pointerdown", press);
        btn.addEventListener("pointerup", release);
        btn.addEventListener("pointercancel", release);
        btn.addEventListener("pointerleave", release);
        btn.addEventListener("contextmenu", e => e.preventDefault());
      });
    }

    window.addEventListener("keydown", e => {
      if (e.target.matches("input, textarea") || !boat || boat.mode === "auto") return;
      if (["KeyW","KeyA","KeyS","KeyD","ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(e.code)) {
        e.preventDefault();
        keys.add(e.code);
        InfoScene.enterManual();
      }
    });
    window.addEventListener("keyup", e => keys.delete(e.code));
    window.addEventListener("blur", () => keys.clear());
    /* 尺寸变化：除了 resize 事件，再用 ResizeObserver 兜底（手机浏览器地址栏伸缩、分屏、拖到另一块屏幕等场景下 resize 并不总是可靠）；
       浏览器缩放或换屏时像素比也会变，一并更新 */
    let lastW = 0, lastH = 0, lastDpr = 0;
    const applySize = () => {
      const dpr = Math.min(devicePixelRatio || 1, isCoarse ? 1.5 : 1.8);
      if (innerWidth === lastW && innerHeight === lastH && dpr === lastDpr) return;
      lastW = innerWidth; lastH = innerHeight; lastDpr = dpr;
      measureLabels();
      renderer.setPixelRatio(dpr);
      camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight);
    };
    window.addEventListener("resize", applySize);
    if (window.ResizeObserver) new ResizeObserver(applySize).observe(document.documentElement);
    /* 显卡重置后（标签页被回收、驱动更新等）阴影贴图要重画一遍 */
    renderer.domElement.addEventListener("webglcontextrestored", () => { renderer.shadowMap.needsUpdate = true; });
  }

  function animate() {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), .05);
    const t = clock.getElapsedTime();
    const wt = reducedMotion ? t * .15 : t;   // 系统开了「减少动态效果」时，风和浪都放慢
    water.material.uniforms.time.value += dt * (reducedMotion ? .08 : .65);
    windUniform.value = wt;
    waveUniform.value = wt;
    causticUniform.value = wt * .7;
    glowMat.color.setScalar(.93 + Math.sin(t * 9) * .07);   // 火光轻微闪烁

    updateBoat(dt, wt);
    updateFishSchools(t, dt);
    updateCamera(dt);
    updateWildlife(dt, t);
    updateSeaLife(dt, t);
    updateFloaters(wt);
    updateAIRig(reducedMotion ? t * .35 : t);
    updateLabels();

    /* 阴影覆盖镜头关注区域：总览保持全群岛，聚焦时收紧范围以提高近处阴影精度 */
    const shadowZoom = desRadius < 30;
    const span = shadowZoom ? 24 : 43;
    const shadowTx = shadowZoom ? desTarget.x : 0, shadowTz = shadowZoom ? desTarget.z : 0;
    sunLight.target.position.x += (shadowTx - sunLight.target.position.x) * .08;
    sunLight.target.position.z += (shadowTz - sunLight.target.position.z) * .08;
    sunLight.position.set(sunLight.target.position.x + sunVector.x * 80, sunVector.y * 80, sunLight.target.position.z + sunVector.z * 80);
    if (Math.abs(sunLight.shadow.camera.left + span) > .01) {
      sunLight.shadow.camera.left = -span; sunLight.shadow.camera.right = span;
      sunLight.shadow.camera.top = span; sunLight.shadow.camera.bottom = -span;
      sunLight.shadow.camera.updateProjectionMatrix();
    }
    if (!isCoarse || (performance.now() * .03 | 0) % 2 === 0) renderer.shadowMap.needsUpdate = true;

    /* 岸边的浪花一圈一圈地进退 */
    shoreFoams.forEach(f => {
      const s = Math.sin(wt * 1.15 + f.phase);
      f.mesh.material.opacity = f.base * (.8 + .5 * s);
      f.mesh.scale.setScalar(1 + .03 * s);
    });

    clouds.forEach(c => {
      c.angle += dt * c.speed * (reducedMotion ? .1 : 1);
      c.group.position.set(Math.cos(c.angle) * c.ring, c.y + Math.sin(t * .3 + c.ring) * .3, Math.sin(c.angle) * c.ring);
      /* 相机拉远/旋转时云可能飞到镜头和场景之间，过近就隐藏，避免一整片云糊住地图 */
      c.group.visible = c.group.position.distanceToSquared(camera.position) > 48 * 48;
    });
    for (let i = ripples.length - 1; i >= 0; i--) {
      const r = ripples[i]; r.age += dt;
      const p = r.age / r.life;
      r.mesh.scale.setScalar(1 + p * r.size);
      r.mesh.material.opacity = Math.max(0, (1 - p) * .55);
      if (p >= 1) { scene.remove(r.mesh); r.mesh.geometry.dispose(); r.mesh.material.dispose(); ripples.splice(i, 1); }
    }
    islands.forEach(it => {
      const wanted = hoveredId === it.cfg.id ? 1.045 : 1;
      it.hoverT += (wanted - it.hoverT) * Math.min(1, dt * 8);
      it.group.scale.setScalar(it.hoverT);
    });
    renderer.render(scene, camera);
  }

  window.InfoScene = InfoScene;
})();
