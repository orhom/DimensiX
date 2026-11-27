import type { EditorLanguage } from '../project/ProjectTypes';
import type { NodeType } from '../scene/SceneNode';

export interface TranslationStrings {
  appName: string;
  projects: string;
  save: string;
  saved: string;
  unsaved: string;
  undo: string;
  redo: string;
  settings: string;
  renderSettings: string;
  renderButtonShort: string;
  exportImage: string;
  exportShort: string;
  hierarchy: string;
  inspector: string;
  addElements: string;
  lightsMenu: string;
  importModel: string;
  importing: string;
  viewport: string;
  emptySceneHint: string;
  noSelectionTitle: string;
  noSelectionHint: string;
  transform: string;
  position: string;
  rotation: string;
  scale: string;
  resetTransform: string;
  material: string;
  materialPresets: string;
  presetMatte: string;
  presetChrome: string;
  presetGlass: string;
  transmission: string;
  ior: string;
  light: string;
  lightAngle: string;
  lightPenumbra: string;
  lightWidth: string;
  lightHeight: string;
  castShadow: string;
  modelInfo: string;
  modelFormat: string;
  modelMeshes: string;
  modelTriangles: string;
  cameraNodeTitle: string;
  cameraNear: string;
  cameraFar: string;
  alignViewToCamera: string;
  color: string;
  roughness: string;
  metalness: string;
  wireframe: string;
  intensity: string;
  distance: string;
  name: string;
  parentGroup: string;
  rootLevel: string;
  duplicate: string;
  delete: string;
  hide: string;
  show: string;
  lock: string;
  unlock: string;
  moveMode: string;
  rotateMode: string;
  scaleMode: string;
  focusSelected: string;
  resetCamera: string;
  orbitCameraMode: string;
  freeCameraMode: string;
  freeMoveForward: string;
  freeMoveBackward: string;
  freeMoveLeft: string;
  freeMoveRight: string;
  freeMoveUp: string;
  freeMoveDown: string;
  cameraPerspective: string;
  cameraTop: string;
  cameraFront: string;
  cameraSide: string;
  engineRealtime: string;
  enginePathTracing: string;
  ptModeInteractive: string;
  ptModeConverging: string;
  ptModeIdle: string;
  ptSamplesLabel: string;
  projectManagerTitle: string;
  newProjectName: string;
  createProject: string;
  templateShowcase: string;
  templateStarter: string;
  templateCalibration: string;
  templateEmpty: string;
  savedProjects: string;
  open: string;
  active: string;
  renameProject: string;
  nodesCount: string;
  settingsTitle: string;
  renderEngineLabel: string;
  showGrid: string;
  showAxes: string;
  snapToGrid: string;
  cameraFov: string;
  language: string;
  close: string;
  cancel: string;
  confirm: string;
  nodeTypes: Record<NodeType, string>;
  pbrMaterials: {
    sectionTitle: string;
    mapsTitle: string;
    upload: string;
    replace: string;
    remove: string;
    noMap: string;
    restoreModelMaterials: string;
    uvTitle: string;
    uvLockAspect: string;
    uvReset: string;
    uvScaleX: string;
    uvScaleY: string;
    uvOffsetX: string;
    uvOffsetY: string;
    opacity: string;
    normalStrength: string;
    aoIntensity: string;
    heightScale: string;
    emissiveColor: string;
    emissiveIntensity: string;
    glowIntensity: string;
    glowColor: string;
    bloomQuickTitle: string;
    submeshBannerPrefix: string;
    backToFullModel: string;
    submeshPartsTitle: string;
    restoreSubmeshDefault: string;
    doubleTapSubmeshHint: string;
    specularColor: string;
    specularIntensity: string;
    doubleSided: string;
    validationTitle: string;
    validationNoIssues: string;
    textureDebuggerTitle: string;
    debugColSlot: string;
    debugColSource: string;
    debugColStatus: string;
    debugColDimensions: string;
    debugColColorSpace: string;
    debugColWrap: string;
    debugStatusLoaded: string;
    debugStatusMissing: string;
    debugStatusEmpty: string;
    slots: {
      baseColor: string;
      normal: string;
      roughness: string;
      metalness: string;
      ao: string;
      height: string;
      opacity: string;
      emissive: string;
      specular: string;
    };
  };
  worldPanel: {
    buttonShort: string;
    title: string;
    skyVisibilityTitle: string;
    backgroundSettingsTitle: string;
    backgroundTypeLabel: string;
    bgTypeSky: string;
    bgTypeSolid: string;
    skyVisibleLabel: string;
    envLightingLabel: string;
    solidBgColorLabel: string;
    bgHexLabel: string;
    bgPresetGray: string;
    bgPresetBlack: string;
    bgPresetStudio: string;
    bgBrightness: string;
    bgExposure: string;
    skyPresetsTitle: string;
    presets: {
      clear_blue: string;
      sunset: string;
      sunrise: string;
      cloudy: string;
      overcast: string;
      night: string;
      moonlight: string;
      stormy: string;
      golden_hour: string;
    };
    customHdriTitle: string;
    uploadEnvFile: string;
    clearEnvFile: string;
    badgeHdr: string;
    badgeLdr: string;
    hdriRotation: string;
    envIntensity: string;
    worldExposure: string;
    dayNightTitle: string;
    dayNightEnable: string;
    timeOfDay: string;
    dayOfYear: string;
    autoCycle: string;
    play: string;
    pause: string;
    cycleSpeed: string;
    sunIntensity: string;
    moonIntensity: string;
    starDensity: string;
    cloudsTitle: string;
    cloudsEnable: string;
    cloudDensity: string;
    cloudCoverage: string;
    cloudSpeed: string;
    cloudAltitude: string;
    cloudColor: string;
    fogTitle: string;
    fogEnable: string;
    fogDensity: string;
    fogColor: string;
    fogStart: string;
    fogEnd: string;
    heightFog: string;
  };
  scriptPanel: {
    buttonShort: string;
    title: string;
    subtitle: string;
    presetsLabel: string;
    savedScriptsLabel: string;
    scriptNamePlaceholder: string;
    saveScript: string;
    run: string;
    running: string;
    stop: string;
    clearGenerated: string;
    undoBatch: string;
    logsTitle: string;
    emptyLog: string;
    generatedBadge: string;
    commandsLabel: string;
  };
  profiler: {
    buttonShort: string;
    title: string;
    fps: string;
    frameTime: string;
    objects: string;
    triangles: string;
    originalTris: string;
    drawCalls: string;
    ram: string;
    unsupported: string;
    gpuMem: string;
    gpuGeos: string;
    gpuTextures: string;
    modelLoad: string;
    bvhTime: string;
    engine: string;
    lod: string;
  };
  exportModal: {
    title: string;
    subtitle: string;
    engineLabel: string;
    aspectSectionTitle: string;
    aspectSquare: string;
    aspectLandscape: string;
    aspectPortrait: string;
    aspectStandard: string;
    aspectPhoto: string;
    aspectCustom: string;
    ratioWidthLabel: string;
    ratioHeightLabel: string;
    resolutionSectionTitle: string;
    resolutionCustom: string;
    customWidthLabel: string;
    customHeightLabel: string;
    samplesLabel: string;
    outputSummaryLabel: string;
    pixelsLabel: string;
    estMemoryLabel: string;
    tileModeLabel: string;
    tileGridLabel: string;
    startRender: string;
    pauseRender: string;
    resumeRender: string;
    cancelRender: string;
    rendering: string;
    pausedLabel: string;
    completedLabel: string;
    cancelledLabel: string;
    idleLabel: string;
    downloadPng: string;
    previewEmpty: string;
    elapsedLabel: string;
    speedLabel: string;
    tilesLabel: string;
    showTileOverlayLabel: string;
  };
  renderPanel: {
    title: string;
    subtitle: string;
    resetDefaults: string;
    presetsLabel: string;
    presetPerformance: string;
    presetBalanced: string;
    presetCinematic: string;
    groupImageQuality: string;
    groupLightingVisual: string;
    groupPerformance: string;
    resolution: string;
    resolutionDesc: string;
    resolutionNative: string;
    renderScale: string;
    renderScaleDesc: string;
    pixelRatio: string;
    pixelRatioDesc: string;
    antiAliasing: string;
    antiAliasingDesc: string;
    aaNone: string;
    shadowQuality: string;
    shadowQualityDesc: string;
    ambientOcclusion: string;
    ambientOcclusionDesc: string;
    exposure: string;
    exposureDesc: string;
    gamma: string;
    gammaDesc: string;
    contrast: string;
    contrastDesc: string;
    bloom: string;
    bloomDesc: string;
    bloomIntensity: string;
    bloomThreshold: string;
    bloomRadius: string;
    dof: string;
    dofDesc: string;
    dofFocusDistance: string;
    dofAperture: string;
    motionBlur: string;
    motionBlurDesc: string;
    motionBlurAmount: string;
    previewQuality: string;
    previewQualityDesc: string;
    renderQuality: string;
    renderQualityDesc: string;
    textureQuality: string;
    textureQualityDesc: string;
    shadowResolution: string;
    shadowResolutionDesc: string;
    performanceMode: string;
    performanceModeDesc: string;
    lodDist1: string;
    lodDist2: string;
    distanceCulling: string;
    distanceCullingDesc: string;
    distanceCullingMax: string;
    levelOff: string;
    levelLow: string;
    levelMedium: string;
    levelHigh: string;
    levelDraft: string;
    levelStandard: string;
    debugModeLabel: string;
    debugModeDesc: string;
    debugModes: {
      lit: string;
      baseColor: string;
      normal: string;
      roughness: string;
      metalness: string;
      ao: string;
      height: string;
      emission: string;
    };
  };
}

const AR_STRINGS: TranslationStrings = {
  appName: 'DimensiX',
  projects: 'المشاريع',
  save: 'حفظ',
  saved: 'محفوظ',
  unsaved: 'تغييرات غير محفوظة',
  undo: 'تراجع',
  redo: 'إعادة',
  settings: 'الإعدادات',
  renderSettings: 'إعدادات التصيير',
  renderButtonShort: 'التصيير',
  exportImage: 'تصيير وتصدير صورة',
  exportShort: 'تصدير',
  hierarchy: 'الهيكلة',
  inspector: 'الخصائص',
  addElements: 'إضافة عناصر',
  lightsMenu: 'إضاءة',
  importModel: 'استيراد مجسم',
  importing: 'جاري الاستيراد...',
  viewport: 'المشهد',
  emptySceneHint: 'المشهد فارغ. أضف عنصراً من شريط الأدوات للبدء.',
  noSelectionTitle: 'لا يوجد عنصر محدد',
  noSelectionHint: 'اختر عنصراً من المشهد ثلاثي الأبعاد أو من قائمة الهيكلة لعرض وتعديل خصائصه.',
  transform: 'التحويل الهندسي',
  position: 'الموقع',
  rotation: 'الدوران',
  scale: 'الحجم',
  resetTransform: 'إعادة ضبط التحويل',
  material: 'الخامة الفيزيائية',
  materialPresets: 'نماذج خامات',
  presetMatte: 'مطفي',
  presetChrome: 'معدن عاكس',
  presetGlass: 'زجاج منكسر',
  transmission: 'الشفافية والانكسار',
  ior: 'معامل الانكسار (IOR)',
  light: 'خصائص الإضاءة',
  lightAngle: 'زاوية المخروط',
  lightPenumbra: 'نعومة الحواف',
  lightWidth: 'عرض الإضاءة',
  lightHeight: 'ارتفاع الإضاءة',
  castShadow: 'إلقاء الظلال',
  modelInfo: 'بيانات المجسم المستورد',
  modelFormat: 'الصيغة',
  modelMeshes: 'الأجزاء',
  modelTriangles: 'المثلثات',
  cameraNodeTitle: 'خصائص الكاميرا',
  cameraNear: 'الحد القريب (Near)',
  cameraFar: 'الحد البعيد (Far)',
  alignViewToCamera: 'معاينة المشهد من هذه الكاميرا',
  color: 'اللون',
  roughness: 'الخشونة',
  metalness: 'المعدنية',
  wireframe: 'شبكة سلكية',
  intensity: 'الشدة',
  distance: 'المدى',
  name: 'الاسم',
  parentGroup: 'المجموعة الأب',
  rootLevel: 'الجذر الرئيسي',
  duplicate: 'نسخ',
  delete: 'حذف',
  hide: 'إخفاء',
  show: 'إظهار',
  lock: 'قفل',
  unlock: 'فتح القفل',
  moveMode: 'تحريك',
  rotateMode: 'تدوير',
  scaleMode: 'تحجيم',
  focusSelected: 'تركيز على المحدد',
  resetCamera: 'إعادة الكاميرا',
  orbitCameraMode: 'مدار',
  freeCameraMode: 'حرة',
  freeMoveForward: 'تحريك للأمام',
  freeMoveBackward: 'تحريك للخلف',
  freeMoveLeft: 'تحريك لليسار',
  freeMoveRight: 'تحريك لليمين',
  freeMoveUp: 'صعود للأعلى',
  freeMoveDown: 'نزول للأسفل',
  cameraPerspective: 'منظور',
  cameraTop: 'علوي',
  cameraFront: 'أمامي',
  cameraSide: 'جانبي',
  engineRealtime: 'Real-Time',
  enginePathTracing: 'Path Tracing',
  ptModeInteractive: 'حركة (5 عينات)',
  ptModeConverging: 'تراكم',
  ptModeIdle: 'مكتمل',
  ptSamplesLabel: 'عينات',
  projectManagerTitle: 'إدارة المشاريع والمشاهد',
  newProjectName: 'اسم المشروع الجديد',
  createProject: 'إنشاء مشروع',
  templateShowcase: 'مشهد عرض فيزيائي (GLB + إضاءات)',
  templateStarter: 'مشهد استوديو أولي',
  templateCalibration: 'مشهد معايرة الخامات (PBR + HDRI)',
  templateEmpty: 'مشهد فارغ',
  savedProjects: 'المشاريع المحفوظة محلياً',
  open: 'فتح',
  active: 'نشط',
  renameProject: 'تعديل الاسم',
  nodesCount: 'عنصر',
  settingsTitle: 'إعدادات المحرر والرندر',
  renderEngineLabel: 'محرك الرندر النشط',
  showGrid: 'إظهار الشبكة الأرضية',
  showAxes: 'إظهار محاور الإحداثيات',
  snapToGrid: 'التقاط للشبكة (Snap)',
  cameraFov: 'زاوية الكاميرا (FOV)',
  language: 'لغة الواجهة',
  close: 'إغلاق',
  cancel: 'إلغاء',
  confirm: 'تأكيد',
  nodeTypes: {
    box: 'مكعب',
    sphere: 'كرة',
    cylinder: 'أسطوانة',
    cone: 'مخروط',
    torus: 'حلقة',
    plane: 'مستوى',
    group: 'مجموعة',
    pointLight: 'إضاءة نقطية',
    directionalLight: 'إضاءة شمسية',
    spotLight: 'إضاءة موجهة',
    areaLight: 'إضاءة مساحية',
    camera: 'كاميرا',
    model: 'مجسم مستورد',
  },
  pbrMaterials: {
    sectionTitle: 'الخامات (Materials)',
    mapsTitle: 'خرائط الخامة الفيزيائية (PBR)',
    upload: 'رفع',
    replace: 'استبدال',
    remove: 'إزالة',
    noMap: 'بدون خريطة',
    restoreModelMaterials: 'استعادة خامات المجسم الأصلية',
    uvTitle: 'تكرار الخامات (Texture Repeat / Tiling)',
    uvLockAspect: 'قفل النسبة (Lock Aspect)',
    uvReset: 'إعادة ضبط',
    uvScaleX: 'التكرار الأفقي (U)',
    uvScaleY: 'التكرار العمودي (V)',
    uvOffsetX: 'الإزاحة U',
    uvOffsetY: 'الإزاحة V',
    opacity: 'الشفافية (Opacity)',
    normalStrength: 'قوة النورمال',
    aoIntensity: 'شدة الإطباق المحيطي (AO)',
    heightScale: 'عمق الارتفاع / الإزاحة',
    emissiveColor: 'لون الانبعاث',
    emissiveIntensity: 'شدة الانبعاث الضوئي',
    glowIntensity: 'شدة التوهج (Glow Intensity)',
    glowColor: 'لون التوهج',
    bloomQuickTitle: 'إعدادات انتشار التوهج (Bloom)',
    submeshBannerPrefix: 'تعديل جزء مستقل',
    backToFullModel: 'العودة للمجسم الكامل',
    submeshPartsTitle: 'أجزاء المجسم (انقر للتعديل أو نقر مزدوج بالمشهد)',
    restoreSubmeshDefault: 'استعادة خامة الجزء الأصلية',
    doubleTapSubmeshHint: 'انقر مرتين على أي جزء في المشهد ثلاثي الأبعاد لتحديده وتعديل خامته مستقلاً.',
    specularColor: 'لون اللمعان (Specular)',
    specularIntensity: 'شدة اللمعان (Specular)',
    doubleSided: 'عرض الوجهين (Double-Sided)',
    validationTitle: 'فحص صحة الخامة (Material Validation)',
    validationNoIssues: 'الخامة سليمة بدون أخطاء',
    textureDebuggerTitle: 'مصحح الخرائط (Texture Debugger)',
    debugColSlot: 'القناة',
    debugColSource: 'المصدر',
    debugColStatus: 'الحالة',
    debugColDimensions: 'الأبعاد',
    debugColColorSpace: 'الفضاء',
    debugColWrap: 'التكرار',
    debugStatusLoaded: 'محمّلة',
    debugStatusMissing: 'مفقودة',
    debugStatusEmpty: 'غير مرتبطة',
    slots: {
      baseColor: 'Base Color / Albedo',
      normal: 'Normal Map',
      roughness: 'Roughness',
      metalness: 'Metallic',
      ao: 'Ambient Occlusion',
      height: 'Height / Displacement',
      opacity: 'Opacity',
      emissive: 'Emissive',
      specular: 'Specular',
    },
  },
  worldPanel: {
    buttonShort: 'العالم',
    title: 'إعدادات العالم والبيئة',
    skyVisibilityTitle: 'إعدادات الخلفية وإضاءة البيئة',
    backgroundSettingsTitle: 'إعدادات الخلفية (Background Settings)',
    backgroundTypeLabel: 'نوع الخلفية',
    bgTypeSky: 'سماء (Sky)',
    bgTypeSolid: 'لون صلب (Solid Color)',
    skyVisibleLabel: 'إظهار السماء (Sky Visibility)',
    envLightingLabel: 'إضاءة البيئة والانعكاسات (Environment Lighting)',
    solidBgColorLabel: 'لون الخلفية',
    bgHexLabel: 'كود HEX',
    bgPresetGray: 'رمادي #808080',
    bgPresetBlack: 'أسود',
    bgPresetStudio: 'داكن',
    bgBrightness: 'سطوع الخلفية (Brightness)',
    bgExposure: 'تعريض الخلفية (Exposure)',
    skyPresetsTitle: 'السمات الجاهزة للسماء',
    presets: {
      clear_blue: 'سماء صافية',
      sunset: 'غروب',
      sunrise: 'شروق',
      cloudy: 'غائم',
      overcast: 'ملبد بالغيوم',
      night: 'ليلي',
      moonlight: 'ضوء القمر',
      stormy: 'عاصف',
      golden_hour: 'الساعة الذهبية',
    },
    customHdriTitle: 'خريطة بيئية مخصصة (HDR / EXR / LDR)',
    uploadEnvFile: 'رفع ملف بيئة محلي',
    clearEnvFile: 'العودة للسماء الإجرائية',
    badgeHdr: 'HDRI حقيقي',
    badgeLdr: 'صورة LDR',
    hdriRotation: 'دوران البيئة',
    envIntensity: 'شدة الإضاءة البيئية',
    worldExposure: 'التعرض العالمي (Exposure)',
    dayNightTitle: 'دورة الليل والنهار الديناميكية',
    dayNightEnable: 'تفعيل دورة الشمس والقمر',
    timeOfDay: 'وقت اليوم',
    dayOfYear: 'يوم السنة',
    autoCycle: 'تشغيل الدورة التلقائية',
    play: 'تشغيل',
    pause: 'إيقاف',
    cycleSpeed: 'سرعة الدورة',
    sunIntensity: 'شدة الشمس',
    moonIntensity: 'شدة القمر',
    starDensity: 'كثافة النجوم',
    cloudsTitle: 'السحب الإجرائية',
    cloudsEnable: 'تفعيل السحب',
    cloudDensity: 'كثافة السحب',
    cloudCoverage: 'تغطية السماء',
    cloudSpeed: 'سرعة حركة السحب',
    cloudAltitude: 'ارتفاع السحب',
    cloudColor: 'لون السحب',
    fogTitle: 'الضباب العمقي والارتفاعي',
    fogEnable: 'تفعيل الضباب',
    fogDensity: 'كثافة الضباب',
    fogColor: 'لون الضباب',
    fogStart: 'بداية الضباب',
    fogEnd: 'نهاية الضباب',
    heightFog: 'ضباب الارتفاع',
  },
  scriptPanel: {
    buttonShort: 'سكربت',
    title: 'منشئ السكربت الإجرائي',
    subtitle: 'بيئة Worker معزولة لبناء المجسمات والخامات برمجياً محلياً',
    presetsLabel: 'نماذج برمجية جاهزة',
    savedScriptsLabel: 'السكربتات المحفوظة محلياً',
    scriptNamePlaceholder: 'اسم السكربت للحفظ...',
    saveScript: 'حفظ',
    run: 'تشغيل',
    running: 'جاري التنفيذ...',
    stop: 'إيقاف',
    clearGenerated: 'مسح المولّد',
    undoBatch: 'تراجع ذري',
    logsTitle: 'سجل التنفيذ',
    emptyLog: 'اختر نموذجاً أو اكتب كود DimensiX ثم اضغط تشغيل.',
    generatedBadge: 'مولّد إجرائياً',
    commandsLabel: 'أوامر',
  },
  profiler: {
    buttonShort: 'الأداء',
    title: 'مراقب الأداء الحقيقي (Profiler)',
    fps: 'معدل الإطارات (FPS)',
    frameTime: 'زمن الإطار',
    objects: 'العناصر',
    triangles: 'المثلثات المعروضة',
    originalTris: 'المثلثات الأصلية',
    drawCalls: 'نداءات الرسم (Draws)',
    ram: 'الذاكرة (JS Heap)',
    unsupported: 'غير متاح',
    gpuMem: 'ذاكرة الأصول (GPU/Scene)',
    gpuGeos: 'أشكال GPU',
    gpuTextures: 'خامات GPU',
    modelLoad: 'تحميل آخر مجسم',
    bvhTime: 'بناء/تحديث BVH',
    engine: 'المحرك النشط',
    lod: 'مستوى التفاصيل (LOD)',
  },
  exportModal: {
    title: 'استوديو تصيير وتصدير الصور',
    subtitle: 'ضبط نسبة الإطار ودقة الإخراج وعينات Path Tracing حتى 1024 SPP مع البناء التدريجي المباشر',
    engineLabel: 'محرك التصيير',
    aspectSectionTitle: 'أ. نسبة الإطار (Aspect Ratio)',
    aspectSquare: 'مربع',
    aspectLandscape: 'عريض',
    aspectPortrait: 'طولي',
    aspectStandard: 'قياسي',
    aspectPhoto: 'تصوير',
    aspectCustom: 'نسبة مخصصة',
    ratioWidthLabel: 'عرض النسبة',
    ratioHeightLabel: 'ارتفاع النسبة',
    resolutionSectionTitle: 'ب. دقة الإخراج (Output Resolution)',
    resolutionCustom: 'مخصصة',
    customWidthLabel: 'العرض (px)',
    customHeightLabel: 'الارتفاع (px)',
    samplesLabel: 'عينات Path Tracing (حتى 1024)',
    outputSummaryLabel: 'أبعاد الإخراج النهائية',
    pixelsLabel: 'إجمالي البكسلات',
    estMemoryLabel: 'الذاكرة المتوقعة',
    tileModeLabel: 'نظام المعالجة',
    tileGridLabel: 'عرض شبكة المربعات',
    startRender: 'بدء التصيير',
    pauseRender: 'إيقاف مؤقت',
    resumeRender: 'استئناف',
    cancelRender: 'إلغاء',
    rendering: 'جاري التتبع الفيزيائي...',
    pausedLabel: 'متوقف مؤقتاً',
    completedLabel: 'اكتمل التصيير بنجاح',
    cancelledLabel: 'تم إيقاف التصيير',
    idleLabel: 'جاهز للتصيير',
    downloadPng: 'حفظ الصورة (PNG)',
    previewEmpty: 'اضغط "بدء التصيير" لبدء البناء التدريجي للمشهد أمامك لحظة بلحظة.',
    elapsedLabel: 'الوقت',
    speedLabel: 'السرعة',
    tilesLabel: 'المربعات',
    showTileOverlayLabel: 'حدود المربعات',
  },
  renderPanel: {
    title: 'إعدادات التصيير وجودة المشهد',
    subtitle: 'ضبط الدقة والإضاءة والمعالجة البصرية والأداء الفوري',
    resetDefaults: 'إعادة الافتراضي',
    presetsLabel: 'أوضاع جاهزة',
    presetPerformance: 'أداء سريع',
    presetBalanced: 'متوازن',
    presetCinematic: 'سينمائي',
    groupImageQuality: 'جودة الصورة',
    groupLightingVisual: 'الإضاءة والجودة البصرية',
    groupPerformance: 'الأداء',
    resolution: 'دقة الصورة (Resolution)',
    resolutionDesc: 'تحديد أبعاد الإخراج القصوى للعرض والتصيير النهائي.',
    resolutionNative: 'دقة الشاشة الأصلية',
    renderScale: 'نسبة التصيير الداخلي (Render Scale)',
    renderScaleDesc: 'مضاعف دقة التصيير الداخلية قبل العرض على الشاشة.',
    pixelRatio: 'كثافة البكسلات (Pixel Ratio)',
    pixelRatioDesc: 'عدد البكسلات المستخدمة لكل نقطة عرض لزيادة الحدة.',
    antiAliasing: 'منع التعرج (Anti-Aliasing)',
    antiAliasingDesc: 'تنعيم الحواف المتعرجة للأجسام ثلاثية الأبعاد.',
    aaNone: 'إيقاف',
    shadowQuality: 'جودة الظلال (Shadow Quality)',
    shadowQualityDesc: 'تحديد نعومة ودقة ترشيح الظلال الساقطة.',
    ambientOcclusion: 'ظلال التلامس (Ambient Occlusion)',
    ambientOcclusionDesc: 'إضافة تظليل دقيق في الزوايا ونقاط التلامس لإبراز العمق.',
    exposure: 'التعرض الضوئي (Exposure)',
    exposureDesc: 'التحكم بالسطوع الكلي للإضاءة داخل المشهد.',
    gamma: 'استجابة السطوع (Gamma)',
    gammaDesc: 'ضبط منحنى استجابة الدرجات اللونية بين الظلال والإضاءة.',
    contrast: 'التباين (Contrast)',
    contrastDesc: 'زيادة أو تقليل الفارق بين المناطق الداكنة والمضيئة.',
    bloom: 'التوهج الضوئي (Bloom)',
    bloomDesc: 'إضافة هالة توهج ناعمة حول الأسطح والمصادر شديدة السطوع.',
    bloomIntensity: 'شدة التوهج',
    bloomThreshold: 'عتبة التوهج (Threshold)',
    bloomRadius: 'انتشار التوهج (Spread)',
    dof: 'عمق المجال (Depth of Field)',
    dofDesc: 'محاكاة تركيز العدسة وعزل الخلفية عن المسافة البؤرية.',
    dofFocusDistance: 'مسافة التركيز',
    dofAperture: 'فتحة العدسة',
    motionBlur: 'ضبابية الحركة (Motion Blur)',
    motionBlurDesc: 'إضافة أثر حركة سلس أثناء تحريك الكاميرا بسرعة.',
    motionBlurAmount: 'قوة الضبابية',
    previewQuality: 'جودة المعاينة (Preview Quality)',
    previewQualityDesc: 'مستوى دقة العرض التفاعلي أثناء العمل والتحرير.',
    renderQuality: 'جودة التصيير النهائي (Render Quality)',
    renderQualityDesc: 'نمط معالجة الألوان وتدرجات الإضاءة للمشهد.',
    textureQuality: 'جودة الخامات والإضاءة المحيطية',
    textureQualityDesc: 'دقة تفاصيل السطوح والانعكاسات البيئية.',
    shadowResolution: 'دقة خرائط الظلال (Shadow Resolution)',
    shadowResolutionDesc: 'حجم خريطة الظل بالبكسل؛ القيم الأعلى تعطي حواف أدق.',
    performanceMode: 'وضع الأداء العالي (Performance Mode)',
    performanceModeDesc: 'تقليل المؤثرات الثقيلة للحفاظ على سلاسة الإطارات على الهواتف.',
    lodDist1: 'مسافة مستوى التفاصيل المتوسط (LOD 1)',
    lodDist2: 'مسافة مستوى التفاصيل البعيد (LOD 2)',
    distanceCulling: 'إخفاء العناصر البعيدة (Distance Culling)',
    distanceCullingDesc: 'تجاوز المجسمات البعيدة في المعاينة الفورية مع بقائها كاملة في Path Tracing.',
    distanceCullingMax: 'أقصى مسافة عرض',
    levelOff: 'إيقاف',
    levelLow: 'منخفضة',
    levelMedium: 'متوسطة',
    levelHigh: 'عالية',
    levelDraft: 'مسودة',
    levelStandard: 'قياسية',
    debugModeLabel: 'وضع فحص الخامات (Debug View)',
    debugModeDesc: 'عرض القنوات الفيزيائية للخامة مباشرة (Base Color / Normal / Roughness / AO / Emission) لمطابقة المحركين.',
    debugModes: {
      lit: 'مضاء (Lit)',
      baseColor: 'Base Color',
      normal: 'Normal',
      roughness: 'Roughness',
      metalness: 'Metalness',
      ao: 'Ambient Occlusion',
      height: 'Height',
      emission: 'Emission',
    },
  },
};

const EN_STRINGS: TranslationStrings = {
  appName: 'DimensiX',
  projects: 'Projects',
  save: 'Save',
  saved: 'Saved',
  unsaved: 'Unsaved changes',
  undo: 'Undo',
  redo: 'Redo',
  settings: 'Settings',
  renderSettings: 'Render Settings',
  renderButtonShort: 'Settings',
  exportImage: 'Render / Export Image',
  exportShort: 'Export',
  hierarchy: 'Hierarchy',
  inspector: 'Inspector',
  addElements: 'Add Objects',
  lightsMenu: 'Lights',
  importModel: 'Import Model',
  importing: 'Importing...',
  viewport: 'Viewport',
  emptySceneHint: 'Scene is empty. Add an element from the toolbar to begin.',
  noSelectionTitle: 'No Object Selected',
  noSelectionHint: 'Tap an object in the 3D viewport or Hierarchy panel to inspect and edit its properties.',
  transform: 'Transform',
  position: 'Position',
  rotation: 'Rotation',
  scale: 'Scale',
  resetTransform: 'Reset Transform',
  material: 'PBR Material',
  materialPresets: 'Surface Presets',
  presetMatte: 'Matte',
  presetChrome: 'Chrome',
  presetGlass: 'Glass',
  transmission: 'Transmission',
  ior: 'Refractive Index (IOR)',
  light: 'Light Properties',
  lightAngle: 'Cone Angle',
  lightPenumbra: 'Penumbra',
  lightWidth: 'Light Width',
  lightHeight: 'Light Height',
  castShadow: 'Cast Shadow',
  modelInfo: 'Imported Model',
  modelFormat: 'Format',
  modelMeshes: 'Meshes',
  modelTriangles: 'Triangles',
  cameraNodeTitle: 'Camera Properties',
  cameraNear: 'Near Clip',
  cameraFar: 'Far Clip',
  alignViewToCamera: 'View From This Camera',
  color: 'Color',
  roughness: 'Roughness',
  metalness: 'Metalness',
  wireframe: 'Wireframe',
  intensity: 'Intensity',
  distance: 'Distance',
  name: 'Name',
  parentGroup: 'Parent',
  rootLevel: 'Scene Root',
  duplicate: 'Duplicate',
  delete: 'Delete',
  hide: 'Hide',
  show: 'Show',
  lock: 'Lock',
  unlock: 'Unlock',
  moveMode: 'Move',
  rotateMode: 'Rotate',
  scaleMode: 'Scale',
  focusSelected: 'Focus Selected',
  resetCamera: 'Reset Camera',
  orbitCameraMode: 'Orbit',
  freeCameraMode: 'Free',
  freeMoveForward: 'Move Forward',
  freeMoveBackward: 'Move Backward',
  freeMoveLeft: 'Move Left',
  freeMoveRight: 'Move Right',
  freeMoveUp: 'Move Up',
  freeMoveDown: 'Move Down',
  cameraPerspective: 'Persp',
  cameraTop: 'Top',
  cameraFront: 'Front',
  cameraSide: 'Side',
  engineRealtime: 'Real-Time',
  enginePathTracing: 'Path Tracing',
  ptModeInteractive: 'Interactive (5)',
  ptModeConverging: 'Sampling',
  ptModeIdle: 'Converged',
  ptSamplesLabel: 'spp',
  projectManagerTitle: 'Projects & Scenes',
  newProjectName: 'New project name',
  createProject: 'Create Project',
  templateShowcase: 'Physical Showcase (GLB + 4 Lights)',
  templateStarter: 'Studio Starter',
  templateCalibration: 'PBR Calibration (Wood + HDRI)',
  templateEmpty: 'Empty Scene',
  savedProjects: 'Locally Saved Projects',
  open: 'Open',
  active: 'Active',
  renameProject: 'Rename',
  nodesCount: 'nodes',
  settingsTitle: 'Editor & Engine Settings',
  renderEngineLabel: 'Active Render Engine',
  showGrid: 'Show Ground Grid',
  showAxes: 'Show World Axes',
  snapToGrid: 'Grid Snap',
  cameraFov: 'Camera FOV',
  language: 'Interface Language',
  close: 'Close',
  cancel: 'Cancel',
  confirm: 'Confirm',
  nodeTypes: {
    box: 'Cube',
    sphere: 'Sphere',
    cylinder: 'Cylinder',
    cone: 'Cone',
    torus: 'Torus',
    plane: 'Plane',
    group: 'Group',
    pointLight: 'Point Light',
    directionalLight: 'Sun Light',
    spotLight: 'Spot Light',
    areaLight: 'Area Light',
    camera: 'Camera',
    model: '3D Model',
  },
  pbrMaterials: {
    sectionTitle: 'Materials',
    mapsTitle: 'PBR Texture Maps',
    upload: 'Upload',
    replace: 'Replace',
    remove: 'Remove',
    noMap: 'No texture',
    restoreModelMaterials: 'Restore Model Materials',
    uvTitle: 'Texture Repeat / Tiling',
    uvLockAspect: 'Lock Aspect',
    uvReset: 'Reset',
    uvScaleX: 'Horizontal (U)',
    uvScaleY: 'Vertical (V)',
    uvOffsetX: 'Offset U',
    uvOffsetY: 'Offset V',
    opacity: 'Opacity',
    normalStrength: 'Normal Strength',
    aoIntensity: 'AO Intensity',
    heightScale: 'Height Scale',
    emissiveColor: 'Emissive Color',
    emissiveIntensity: 'Emissive Intensity',
    glowIntensity: 'Glow Intensity',
    glowColor: 'Glow Color',
    bloomQuickTitle: 'Bloom Post-Process',
    submeshBannerPrefix: 'Editing Sub-mesh',
    backToFullModel: 'Back to Full Model',
    submeshPartsTitle: 'Model Sub-parts (Click to edit or double-tap in 3D)',
    restoreSubmeshDefault: 'Restore Sub-mesh Default',
    doubleTapSubmeshHint: 'Double-click or double-tap any part in the 3D viewport to edit it independently.',
    specularColor: 'Specular Color',
    specularIntensity: 'Specular Intensity',
    doubleSided: 'Double-Sided',
    validationTitle: 'Material Validation',
    validationNoIssues: 'No material issues detected',
    textureDebuggerTitle: 'Texture Debugger',
    debugColSlot: 'Slot',
    debugColSource: 'Source',
    debugColStatus: 'Status',
    debugColDimensions: 'Size',
    debugColColorSpace: 'Space',
    debugColWrap: 'Wrap',
    debugStatusLoaded: 'Loaded',
    debugStatusMissing: 'Missing',
    debugStatusEmpty: 'Unbound',
    slots: {
      baseColor: 'Base Color / Albedo',
      normal: 'Normal Map',
      roughness: 'Roughness',
      metalness: 'Metallic',
      ao: 'Ambient Occlusion',
      height: 'Height / Displacement',
      opacity: 'Opacity',
      emissive: 'Emissive',
      specular: 'Specular',
    },
  },
  worldPanel: {
    buttonShort: 'World',
    title: 'World & Atmosphere',
    skyVisibilityTitle: 'Background & Environment Controls',
    backgroundSettingsTitle: 'Background Settings',
    backgroundTypeLabel: 'Background Type',
    bgTypeSky: 'Sky',
    bgTypeSolid: 'Solid Color',
    skyVisibleLabel: 'Sky Visibility',
    envLightingLabel: 'Environment Lighting',
    solidBgColorLabel: 'Background Color',
    bgHexLabel: 'HEX',
    bgPresetGray: 'Gray #808080',
    bgPresetBlack: 'Black',
    bgPresetStudio: 'Studio',
    bgBrightness: 'Background Brightness',
    bgExposure: 'Background Exposure',
    skyPresetsTitle: 'Sky Presets',
    presets: {
      clear_blue: 'Clear Blue',
      sunset: 'Sunset',
      sunrise: 'Sunrise',
      cloudy: 'Cloudy',
      overcast: 'Overcast',
      night: 'Night',
      moonlight: 'Moonlight',
      stormy: 'Stormy',
      golden_hour: 'Golden Hour',
    },
    customHdriTitle: 'Custom Environment (HDR / EXR / LDR)',
    uploadEnvFile: 'Upload Environment File',
    clearEnvFile: 'Use Procedural Sky',
    badgeHdr: 'HDRI',
    badgeLdr: 'LDR',
    hdriRotation: 'HDRI Rotation',
    envIntensity: 'Environment Intensity',
    worldExposure: 'World Exposure',
    dayNightTitle: 'Dynamic Day & Night Cycle',
    dayNightEnable: 'Enable Day/Night Cycle',
    timeOfDay: 'Time of Day',
    dayOfYear: 'Day of Year',
    autoCycle: 'Auto Cycle',
    play: 'Play',
    pause: 'Pause',
    cycleSpeed: 'Cycle Speed',
    sunIntensity: 'Sun Intensity',
    moonIntensity: 'Moon Intensity',
    starDensity: 'Star Density',
    cloudsTitle: 'Procedural Clouds',
    cloudsEnable: 'Enable Clouds',
    cloudDensity: 'Cloud Density',
    cloudCoverage: 'Cloud Coverage',
    cloudSpeed: 'Cloud Speed',
    cloudAltitude: 'Cloud Altitude',
    cloudColor: 'Cloud Tint',
    fogTitle: 'Depth & Height Fog',
    fogEnable: 'Enable Fog',
    fogDensity: 'Fog Density',
    fogColor: 'Fog Color',
    fogStart: 'Fog Start',
    fogEnd: 'Fog End',
    heightFog: 'Height Fog',
  },
  scriptPanel: {
    buttonShort: 'Script',
    title: 'Procedural Script Builder',
    subtitle: 'Isolated Web Worker sandbox for local procedural scene building',
    presetsLabel: 'Script Presets',
    savedScriptsLabel: 'Saved Local Scripts',
    scriptNamePlaceholder: 'Script name...',
    saveScript: 'Save',
    run: 'Run',
    running: 'Running...',
    stop: 'Stop',
    clearGenerated: 'Clear Generated',
    undoBatch: 'Undo Batch',
    logsTitle: 'Execution Log',
    emptyLog: 'Pick a preset or write DimensiX commands, then press Run.',
    generatedBadge: 'Procedural',
    commandsLabel: 'cmds',
  },
  profiler: {
    buttonShort: 'Perf',
    title: 'Real-Time Performance Profiler',
    fps: 'FPS',
    frameTime: 'Frame Time',
    objects: 'Objects',
    triangles: 'Rendered Tris',
    originalTris: 'Original Tris',
    drawCalls: 'Draw Calls',
    ram: 'RAM (JS Heap)',
    unsupported: 'Unsupported',
    gpuMem: 'Asset/BVH Bytes',
    gpuGeos: 'GPU Geometries',
    gpuTextures: 'GPU Textures',
    modelLoad: 'Last Model Load',
    bvhTime: 'BVH Build / Refit',
    engine: 'Active Engine',
    lod: 'Active LOD',
  },
  exportModal: {
    title: 'Render & Export Studio',
    subtitle: 'Independent Aspect Ratio, Output Resolution, and progressive Path Tracing up to 1024 SPP',
    engineLabel: 'Render Engine',
    aspectSectionTitle: 'A. Image Aspect Ratio',
    aspectSquare: 'Square',
    aspectLandscape: 'Landscape',
    aspectPortrait: 'Portrait',
    aspectStandard: 'Standard',
    aspectPhoto: 'Photo',
    aspectCustom: 'Custom',
    ratioWidthLabel: 'Ratio W',
    ratioHeightLabel: 'Ratio H',
    resolutionSectionTitle: 'B. Output Resolution',
    resolutionCustom: 'Custom',
    customWidthLabel: 'Width (px)',
    customHeightLabel: 'Height (px)',
    samplesLabel: 'Path Tracing Samples (up to 1024)',
    outputSummaryLabel: 'Target Output',
    pixelsLabel: 'Total Pixels',
    estMemoryLabel: 'Est. Peak RAM',
    tileModeLabel: 'Execution Mode',
    tileGridLabel: 'Tile Grid',
    startRender: 'Start Render',
    pauseRender: 'Pause',
    resumeRender: 'Resume',
    cancelRender: 'Cancel',
    rendering: 'Path Tracing Tiles...',
    pausedLabel: 'Paused',
    completedLabel: 'Render Complete',
    cancelledLabel: 'Render Cancelled',
    idleLabel: 'Ready',
    downloadPng: 'Save Image (PNG)',
    previewEmpty: 'Press "Start Render" to watch the frame build tile by tile and sample by sample.',
    elapsedLabel: 'Elapsed',
    speedLabel: 'Throughput',
    tilesLabel: 'Tiles',
    showTileOverlayLabel: 'Tile Overlay',
  },
  renderPanel: {
    title: 'Render & Visual Settings',
    subtitle: 'Configure output quality, lighting response, post-effects, and performance',
    resetDefaults: 'Reset Defaults',
    presetsLabel: 'Quick Presets',
    presetPerformance: 'Performance',
    presetBalanced: 'Balanced',
    presetCinematic: 'Cinematic',
    groupImageQuality: 'Image Quality',
    groupLightingVisual: 'Lighting & Visual Quality',
    groupPerformance: 'Performance',
    resolution: 'Resolution',
    resolutionDesc: 'Sets the target output resolution cap for viewport and final render.',
    resolutionNative: 'Native Screen',
    renderScale: 'Render Scale',
    renderScaleDesc: 'Internal rendering scale multiplier relative to viewport dimensions.',
    pixelRatio: 'Pixel Ratio',
    pixelRatioDesc: 'Maximum device pixels sampled per logical CSS point.',
    antiAliasing: 'Anti-Aliasing',
    antiAliasingDesc: 'Smooths jagged polygon edges across 3D geometry.',
    aaNone: 'Off',
    shadowQuality: 'Shadow Quality',
    shadowQualityDesc: 'Controls shadow filtering softness and edge precision.',
    ambientOcclusion: 'Ambient Occlusion',
    ambientOcclusionDesc: 'Adds subtle contact darkening in crevices to emphasize depth.',
    exposure: 'Exposure',
    exposureDesc: 'Adjusts overall scene brightness and light energy balance.',
    gamma: 'Gamma',
    gammaDesc: 'Controls midtone brightness response curve.',
    contrast: 'Contrast',
    contrastDesc: 'Adjusts separation between dark shadows and bright highlights.',
    bloom: 'Bloom',
    bloomDesc: 'Adds a soft luminous glow around bright highlights and lights.',
    bloomIntensity: 'Bloom Intensity',
    bloomThreshold: 'Bloom Threshold',
    bloomRadius: 'Bloom Spread / Radius',
    dof: 'Depth of Field',
    dofDesc: 'Simulates camera lens focus and optical background blur.',
    dofFocusDistance: 'Focus Distance',
    dofAperture: 'Aperture',
    motionBlur: 'Motion Blur',
    motionBlurDesc: 'Applies directional frame persistence during rapid camera motion.',
    motionBlurAmount: 'Blur Amount',
    previewQuality: 'Preview Quality',
    previewQualityDesc: 'Interactive viewport detail level while editing the scene.',
    renderQuality: 'Render Quality',
    renderQualityDesc: 'Tone mapping and final shading fidelity level.',
    textureQuality: 'Texture Quality',
    textureQualityDesc: 'Surface detail and environment reflection intensity.',
    shadowResolution: 'Shadow Resolution',
    shadowResolutionDesc: 'Shadow map texture size in pixels; higher yields sharper edges.',
    performanceMode: 'Performance Mode',
    performanceModeDesc: 'Prioritizes smooth frame rates on mobile by bypassing heavy passes.',
    lodDist1: 'Medium LOD Distance (LOD 1)',
    lodDist2: 'Coarse LOD Distance (LOD 2)',
    distanceCulling: 'Distance Culling',
    distanceCullingDesc: 'Hides distant objects in Real-Time preview while preserving full Path Tracing BVH.',
    distanceCullingMax: 'Max Visible Distance',
    levelOff: 'Off',
    levelLow: 'Low',
    levelMedium: 'Medium',
    levelHigh: 'High',
    levelDraft: 'Draft',
    levelStandard: 'Standard',
    debugModeLabel: 'Material Debug View',
    debugModeDesc: 'Inspect raw physical material channels directly across Real-Time and Path Tracing.',
    debugModes: {
      lit: 'Lit (Shaded)',
      baseColor: 'Base Color',
      normal: 'Normal',
      roughness: 'Roughness',
      metalness: 'Metalness',
      ao: 'Ambient Occlusion',
      height: 'Height',
      emission: 'Emission',
    },
  },
};

export function getTranslations(lang: EditorLanguage): TranslationStrings {
  return lang === 'en' ? EN_STRINGS : AR_STRINGS;
}
