{
  "id": "b7d5d253e25d19f5c8a54ce0b90e2033",
  "name": "Flux Arena",
  "nodeJson": {
    "id": "486ef0fd717d964bdd26000a55891737",
    "name": "Flux Arena",
    "type": "node",
    "position": [0, 0, 0],
    "rotation": [0, 0, 0],
    "scale": [1, 1, 1],
    "children": [
      {
        "id": "6b292ad22601d287f0f79aec69f43339",
        "name": "Court",
        "type": "node",
        "position": [0, 0, 0],
        "rotation": [0, 0, 0],
        "scale": [1, 1, 1],
        "children": [
          {
            "id": "066fdf324f5e0233dd02c5400193a851",
            "name": "Surface",
            "type": "model",
            "position": [0, -0.10000000149011612, 0],
            "rotation": [0, 0, 0],
            "scale": [18, 0.20000000298023224, 10],
            "children": [],
            "variables": {
              "__materialId": {
                "type": "string",
                "value": "703b222f45d94a94ed2eee9c0aeac292",
                "access": "public"
              },
              "__scriptId": {
                "type": "string",
                "value": "044be0a04ed82479686f78bcbd3efa1b",
                "access": "public"
              }
            },
            "spawnOnStart": true,
            "model": {
              "geometry": {
                "$geo": {
                  "positions": {
                    "n": [-0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5]
                  },
                  "normals": {
                    "n": [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]
                  },
                  "tangents": {
                    "n": [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]
                  },
                  "bitangents": {
                    "n": [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]
                  },
                  "texCoords": {
                    "n": [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]
                  },
                  "indices": {
                    "n": [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11, 12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23],
                    "bits": 16
                  },
                  "typed": true
                }
              },
              "material": {
                "type": "custom:147mrbsxj26",
                "customMaterial": true,
                "compiledWgsl": "struct DirectionalLight {\n    direction: vec3<f32>,\n    intensity: f32,\n    color: vec3<f32>,\n    angularRadius: f32,\n}\n\nstruct PointLight {\n    position: vec3<f32>,\n    invRangeSquared: f32,\n    color: vec3<f32>,\n    intensity: f32,\n    sourceRadius: f32,\n}\n\nstruct SpotLight {\n    position: vec3<f32>,\n    invRangeSquared: f32,\n    direction: vec3<f32>,\n    sourceRadius: f32,\n    color: vec3<f32>,\n    intensity: f32,\n    coneScale: f32,\n    coneOffset: f32,\n}\n\nstruct SkyLight {\n    sh: array<vec4<f32>, 9>,\n    intensity: f32,\n    enabled: i32,\n    _pad0_: f32,\n    _pad1_: f32,\n}\n\nstruct AreaLightSample {\n    direction: vec3<f32>,\n    normalization: f32,\n}\n\nstruct ClusterUniforms {\n    u_clusterTileScale: vec2<f32>,\n    u_clusterTileBias: vec2<f32>,\n    u_clusterDim: vec3<i32>,\n    u_clusterZScale: f32,\n    u_clusterZBias: f32,\n    u_lightDataMask: i32,\n    u_lightDataShift: i32,\n    u_clusterTableTexel: i32,\n    u_lightRecordTexel: i32,\n    u_lightIndexTexel: i32,\n}\n\nstruct ClusteredLight {\n    light: SpotLight,\n    spotShadowLayer: i32,\n    pointShadowSlot: i32,\n}\n\nstruct CleoEngineUniforms {\n    u_viewPos: vec3<f32>,\n    u_time: f32,\n    u_isTransparent_b: i32,\n    u_view: mat4x4<f32>,\n    u_sceneAmbient: vec3<f32>,\n    u_dirLight: DirectionalLight,\n    u_useEnvMap_b: i32,\n    u_envMapLinear_b: i32,\n    u_resolution: vec2<f32>,\n    u_depthParams: vec4<f32>,\n}\n\nstruct ShadowUniforms {\n    u_cascadeMatrices: array<mat4x4<f32>, 4>,\n    u_farCascadeMatrix: mat4x4<f32>,\n    u_spotShadowMatrices: array<mat4x4<f32>, 4>,\n    u_pointShadowMatrices: array<mat4x4<f32>, 24>,\n    u_cascadeSplits: array<vec4<f32>, 1>,\n    u_cascadeDepthScale: array<vec4<f32>, 1>,\n    u_cascadeTexelSize: array<vec4<f32>, 1>,\n    u_spotShadowTexelScale: array<vec4<f32>, 1>,\n    u_cloudShadowSun: vec4<f32>,\n    u_cloudShadowSlab: vec4<f32>,\n    u_cloudShadowShape: vec4<f32>,\n    u_cloudShadowWind: vec4<f32>,\n    u_shadowTexel: vec2<f32>,\n    u_spotShadowTexel: vec2<f32>,\n    u_pointShadowTexel: vec2<f32>,\n    u_shadowDepthBias: f32,\n    u_shadowNormalBias: f32,\n    u_shadowFilterRadius: f32,\n    u_shadowStrength: f32,\n    u_cascadeBlend: f32,\n    u_spotShadowBias: f32,\n    u_pointShadowBias: f32,\n    u_pointShadowTexelScale: f32,\n    u_farCascadeDistance: f32,\n    u_farCascadeDepthScale: f32,\n    u_farCascadeTexelSize: f32,\n    u_cascadeCount: i32,\n    u_shadowFilterMode: i32,\n    u_shadowsEnabled: i32,\n    u_debugCascades: i32,\n    u_spotShadowsEnabled: i32,\n    u_pointShadowsEnabled: i32,\n}\n\nstruct ShadowUniforms_block_0Fragment {\n    u_shadow: ShadowUniforms,\n}\n\nstruct ClusterUniforms_block_0Fragment {\n    u_cluster: ClusterUniforms,\n}\n\nstruct CleoUserUniforms {\n    u_actors: vec4<f32>,\n    u_orbit: vec2<f32>,\n    u_origin: vec2<f32>,\n}\n\nstruct FragmentOutput {\n    @location(0) fragColor: vec4<f32>,\n}\n\nconst fragPosLightSpace: vec4<f32> = vec4(0f);\nconst PI: f32 = 3.1415927f;\nconst MAX_CASCADES: i32 = 4i;\nconst MAX_SPOT_SHADOWS: i32 = 4i;\nconst MAX_POINT_SHADOWS: i32 = 4i;\nconst CLEO_CLOUD_PERIOD: f32 = 8f;\nconst MIN_PERCEPTUAL_ROUGHNESS: f32 = 0.045f;\nconst HORIZON_FADE: f32 = 1.3f;\nconst TRANSMISSION_DIFFUSE: f32 = 0.2f;\nconst TRANSMISSION_FORWARD: f32 = 3f;\nconst TRANSMISSION_SHARPNESS: f32 = 6f;\nconst TRANSMISSION_AMBIENT: f32 = 0.35f;\n\nvar<private> fragPos_3: vec3<f32>;\nvar<private> fragTexCoord_1: vec2<f32>;\nvar<private> fragTangent_1: vec3<f32>;\nvar<private> fragBitangent_1: vec3<f32>;\nvar<private> fragNormal_1: vec3<f32>;\nvar<private> fragColor: vec4<f32>;\n@group(0) @binding(0) \nvar u_envMap_t: texture_cube<f32>;\n@group(0) @binding(1) \nvar u_envMap_s: sampler;\n@group(0) @binding(2) \nvar u_sceneDepth_t: texture_2d<f32>;\n@group(0) @binding(3) \nvar u_sceneDepth_s: sampler;\n@group(0) @binding(4) \nvar u_sceneColor_t: texture_2d<f32>;\n@group(0) @binding(5) \nvar u_sceneColor_s: sampler;\n@group(1) @binding(4) \nvar<uniform> global: CleoEngineUniforms;\nvar<private> TBN: mat3x3<f32>;\n@group(3) @binding(0) \nvar u_shadowCascades_t: texture_depth_2d_array;\n@group(3) @binding(1) \nvar u_shadowCascades_s: sampler_comparison;\n@group(3) @binding(2) \nvar u_spotShadows_t: texture_depth_2d_array;\n@group(3) @binding(3) \nvar u_spotShadows_s: sampler_comparison;\n@group(3) @binding(4) \nvar u_pointShadows_t: texture_depth_2d_array;\n@group(3) @binding(5) \nvar u_pointShadows_s: sampler_comparison;\n@group(1) @binding(2) \nvar<uniform> global_1: ShadowUniforms_block_0Fragment;\nvar<private> cleoFragCoord: vec2<f32> = vec2(0f);\n@group(1) @binding(6) \nvar<uniform> global_2: ClusterUniforms_block_0Fragment;\n@group(3) @binding(6) \nvar u_lightData_t: texture_2d<f32>;\n@group(3) @binding(7) \nvar u_lightData_s: sampler;\n@group(0) @binding(6) \nvar u_flowMap_t: texture_2d<f32>;\n@group(0) @binding(7) \nvar u_flowMap_s: sampler;\n@group(1) @binding(5) \nvar<uniform> global_3: CleoUserUniforms;\nvar<private> gl_FragCoord_1: vec4<f32>;\n\nfn toLinear(c: vec3<f32>) -> vec3<f32> {\n    var c_1: vec3<f32>;\n\n    c_1 = c;\n    let _e37 = c_1;\n    return pow(_e37, vec3(2.2f));\n}\n\nfn toSrgb(c_2: vec3<f32>) -> vec3<f32> {\n    var c_3: vec3<f32>;\n\n    c_3 = c_2;\n    let _e37 = c_3;\n    return pow(_e37, vec3(0.45454544f));\n}\n\nfn getNormal() -> vec3<f32> {\n    let _e37 = TBN[2];\n    return normalize(_e37);\n}\n\nfn cleoShadowRotation() -> f32 {\n    var _e1_: vec2<f32>;\n\n    let _e48 = cleoFragCoord;\n    _e1_ = _e48;\n    let _e51 = _e1_;\n    return (fract((52.982918f * fract(dot(_e51, vec2<f32>(0.06711056f, 0.00583715f))))) * 6.2831855f);\n}\n\nfn cleoPoisson(i: i32) -> vec2<f32> {\n    var i_1: i32;\n    var disk: array<vec2<f32>, 16> = array<vec2<f32>, 16>(vec2<f32>(-0.94201624f, -0.39906216f), vec2<f32>(0.9455861f, -0.76890725f), vec2<f32>(-0.0941841f, -0.9293887f), vec2<f32>(0.34495938f, 0.2938776f), vec2<f32>(-0.9158858f, 0.45771432f), vec2<f32>(-0.8154423f, -0.87912464f), vec2<f32>(-0.38277543f, 0.27676845f), vec2<f32>(0.974844f, 0.7564838f), vec2<f32>(0.44323325f, -0.97511554f), vec2<f32>(0.5374298f, -0.4737342f), vec2<f32>(-0.2649691f, -0.41893023f), vec2<f32>(0.79197514f, 0.19090188f), vec2<f32>(-0.2418884f, 0.99706507f), vec2<f32>(-0.81409955f, 0.9143759f), vec2<f32>(0.19984126f, 0.78641367f), vec2<f32>(0.14383161f, -0.1410079f));\n    var _e52_: vec2<f32>;\n\n    i_1 = i;\n    let _e116 = i_1;\n    let _e118 = disk[_e116];\n    _e52_ = _e118;\n    let _e120 = _e52_;\n    return _e120;\n}\n\nfn cleoHasFarCascade() -> bool {\n    var _e2_: f32;\n\n    let _e48 = global_1.u_shadow;\n    _e2_ = _e48.u_farCascadeDistance;\n    let _e51 = _e2_;\n    return (_e51 > 0f);\n}\n\nfn cleoLastLayer() -> i32 {\n    var _e2_1: i32;\n    var _e7_: i32;\n    var _e8_: bool;\n    var local: i32;\n\n    let _e48 = global_1.u_shadow;\n    _e2_1 = _e48.u_cascadeCount;\n    let _e51 = global_1.u_shadow;\n    _e7_ = _e51.u_cascadeCount;\n    let _e54 = cleoHasFarCascade();\n    _e8_ = _e54;\n    let _e56 = _e8_;\n    if _e56 {\n        let _e57 = _e7_;\n        local = _e57;\n    } else {\n        let _e58 = _e2_1;\n        local = (_e58 - 1i);\n    }\n    let _e62 = local;\n    return _e62;\n}\n\nfn cleoSplit(i_1_: i32) -> f32 {\n    var i_1_1: i32;\n    var _e3_: i32;\n    var _e7_1: f32;\n    var _e12_: f32;\n\n    i_1_1 = i_1_;\n    let _e50 = global_1.u_shadow;\n    _e3_ = _e50.u_cascadeCount;\n    let _e53 = i_1_1;\n    let _e54 = _e3_;\n    if (_e53 >= _e54) {\n        {\n            let _e56 = global_1.u_shadow;\n            _e7_1 = _e56.u_farCascadeDistance;\n            let _e59 = _e7_1;\n            return _e59;\n        }\n    }\n    let _e60 = i_1_1;\n    let _e65 = global_1.u_shadow.u_cascadeSplits[0][_e60];\n    _e12_ = _e65;\n    let _e67 = _e12_;\n    return _e67;\n}\n\nfn cleoDepthScale(i_2_: i32) -> f32 {\n    var i_2_1: i32;\n    var _e3_1: i32;\n    var _e7_2: f32;\n    var _e12_1: f32;\n\n    i_2_1 = i_2_;\n    let _e50 = global_1.u_shadow;\n    _e3_1 = _e50.u_cascadeCount;\n    let _e53 = i_2_1;\n    let _e54 = _e3_1;\n    if (_e53 >= _e54) {\n        {\n            let _e56 = global_1.u_shadow;\n            _e7_2 = _e56.u_farCascadeDepthScale;\n            let _e59 = _e7_2;\n            return _e59;\n        }\n    }\n    let _e60 = i_2_1;\n    let _e65 = global_1.u_shadow.u_cascadeDepthScale[0][_e60];\n    _e12_1 = _e65;\n    let _e67 = _e12_1;\n    return _e67;\n}\n\nfn cleoTexelSize(i_3_: i32) -> f32 {\n    var i_3_1: i32;\n    var _e3_2: i32;\n    var _e7_3: f32;\n    var _e12_2: f32;\n\n    i_3_1 = i_3_;\n    let _e50 = global_1.u_shadow;\n    _e3_2 = _e50.u_cascadeCount;\n    let _e53 = i_3_1;\n    let _e54 = _e3_2;\n    if (_e53 >= _e54) {\n        {\n            let _e56 = global_1.u_shadow;\n            _e7_3 = _e56.u_farCascadeTexelSize;\n            let _e59 = _e7_3;\n            return _e59;\n        }\n    }\n    let _e60 = i_3_1;\n    let _e65 = global_1.u_shadow.u_cascadeTexelSize[0][_e60];\n    _e12_2 = _e65;\n    let _e67 = _e12_2;\n    return _e67;\n}\n\nfn cleoCascadeMatrix(i_4_: i32) -> mat4x4<f32> {\n    var i_4_1: i32;\n    var _e3_3: i32;\n    var _e7_4: mat4x4<f32>;\n    var _e11_: mat4x4<f32>;\n\n    i_4_1 = i_4_;\n    let _e50 = global_1.u_shadow;\n    _e3_3 = _e50.u_cascadeCount;\n    let _e53 = i_4_1;\n    let _e54 = _e3_3;\n    if (_e53 >= _e54) {\n        {\n            let _e56 = global_1.u_shadow;\n            _e7_4 = _e56.u_farCascadeMatrix;\n            let _e59 = _e7_4;\n            return _e59;\n        }\n    }\n    let _e60 = i_4_1;\n    let _e63 = global_1.u_shadow.u_cascadeMatrices[_e60];\n    _e11_ = _e63;\n    let _e65 = _e11_;\n    return _e65;\n}\n\nfn cleoSpotTexelScale(i_5_: i32) -> f32 {\n    var i_5_1: i32;\n    var _e5_: f32;\n\n    i_5_1 = i_5_;\n    let _e50 = i_5_1;\n    let _e55 = global_1.u_shadow.u_spotShadowTexelScale[0][_e50];\n    _e5_ = _e55;\n    let _e57 = _e5_;\n    return _e57;\n}\n\nfn cleoShadowEnd() -> f32 {\n    var _e2_2: i32;\n    var _e5_1: f32;\n    var _e8_1: f32;\n    var _e9_: bool;\n    var local_1: f32;\n\n    let _e48 = global_1.u_shadow;\n    _e2_2 = _e48.u_cascadeCount;\n    let _e51 = _e2_2;\n    let _e54 = cleoSplit((_e51 - 1i));\n    _e5_1 = _e54;\n    let _e56 = global_1.u_shadow;\n    _e8_1 = _e56.u_farCascadeDistance;\n    let _e59 = cleoHasFarCascade();\n    _e9_ = _e59;\n    let _e61 = _e9_;\n    if _e61 {\n        let _e62 = _e8_1;\n        local_1 = _e62;\n    } else {\n        let _e63 = _e5_1;\n        local_1 = _e63;\n    }\n    let _e65 = local_1;\n    return _e65;\n}\n\nfn cleoShadowFade(viewDepth: f32) -> f32 {\n    var viewDepth_1: f32;\n    var _e1_1: f32;\n    var start: f32;\n\n    viewDepth_1 = viewDepth;\n    let _e50 = cleoShadowEnd();\n    _e1_1 = _e50;\n    let _e52 = _e1_1;\n    start = (_e52 * 0.9f);\n    let _e57 = viewDepth_1;\n    let _e58 = start;\n    let _e60 = _e1_1;\n    let _e61 = start;\n    return (1f - clamp(((_e57 - _e58) / max((_e60 - _e61), 0.0001f)), 0f, 1f));\n}\n\nfn cleoCascadeFor(viewDepth_1_: f32) -> i32 {\n    var viewDepth_1_1: f32;\n    var layer: i32 = 0i;\n    var i_6_: i32 = 0i;\n    var _e1_2: i32;\n    var loop_init: bool = true;\n    var _e18_: i32;\n    var _e5_2: i32;\n    var _e8_2: i32;\n    var _e11_1: i32;\n    var _e13_: i32;\n    var _e14_: f32;\n    var _e16_: i32;\n    var _e20_: i32;\n\n    viewDepth_1_1 = viewDepth_1_;\n    let _e54 = cleoLastLayer();\n    _e1_2 = _e54;\n    let _e56 = _e1_2;\n    layer = _e56;\n    loop {\n        if false {\n            break;\n        }\n        {\n            let _e61 = loop_init;\n            if !(_e61) {\n                {\n                    let _e63 = i_6_;\n                    _e18_ = _e63;\n                    let _e65 = _e18_;\n                    i_6_ = (_e65 + 1i);\n                }\n            }\n            loop_init = false;\n            let _e69 = i_6_;\n            _e5_2 = _e69;\n            let _e71 = _e5_2;\n            if (_e71 < MAX_CASCADES) {\n                {\n                }\n            } else {\n                {\n                    break;\n                }\n            }\n            {\n                let _e73 = i_6_;\n                _e8_2 = _e73;\n                let _e75 = global_1.u_shadow;\n                _e11_1 = _e75.u_cascadeCount;\n                let _e78 = _e8_2;\n                let _e79 = _e11_1;\n                if (_e78 >= _e79) {\n                    {\n                        break;\n                    }\n                }\n                let _e81 = i_6_;\n                _e13_ = _e81;\n                let _e83 = _e13_;\n                let _e84 = cleoSplit(_e83);\n                _e14_ = _e84;\n                let _e86 = viewDepth_1_1;\n                let _e87 = _e14_;\n                if (_e86 < _e87) {\n                    {\n                        let _e89 = i_6_;\n                        _e16_ = _e89;\n                        let _e91 = _e16_;\n                        layer = _e91;\n                        break;\n                    }\n                }\n            }\n        }\n    }\n    let _e92 = layer;\n    _e20_ = _e92;\n    let _e94 = _e20_;\n    return _e94;\n}\n\nfn cleoCascadeContains(layer_1_: i32, worldPos: vec3<f32>) -> bool {\n    var layer_1_1: i32;\n    var worldPos_1: vec3<f32>;\n    var local_2: bool = false;\n    var local_1_: bool = false;\n    var local_2_: bool = false;\n    var local_3_: bool = false;\n    var _e2_3: mat4x4<f32>;\n    var posLS: vec4<f32>;\n    var proj_4_: vec3<f32>;\n    var _e24_: bool;\n    var _e31_: bool;\n    var _e38_: bool;\n    var _e45_: bool;\n\n    layer_1_1 = layer_1_;\n    worldPos_1 = worldPos;\n    let _e60 = layer_1_1;\n    let _e61 = cleoCascadeMatrix(_e60);\n    _e2_3 = _e61;\n    let _e63 = _e2_3;\n    let _e64 = worldPos_1;\n    posLS = (_e63 * vec4<f32>(_e64.x, _e64.y, _e64.z, 1f));\n    let _e72 = posLS;\n    let _e74 = posLS;\n    proj_4_ = (((_e72.xyz / vec3(_e74.w)) * 0.5f) + vec3(0.5f));\n    let _e84 = proj_4_;\n    if (_e84.x >= 0f) {\n        {\n            let _e88 = proj_4_;\n            local_2 = (_e88.x <= 1f);\n        }\n    } else {\n        {\n            local_2 = false;\n        }\n    }\n    let _e93 = local_2;\n    _e24_ = _e93;\n    let _e95 = _e24_;\n    if _e95 {\n        {\n            let _e96 = proj_4_;\n            local_1_ = (_e96.y >= 0f);\n        }\n    } else {\n        {\n            local_1_ = false;\n        }\n    }\n    let _e101 = local_1_;\n    _e31_ = _e101;\n    let _e103 = _e31_;\n    if _e103 {\n        {\n            let _e104 = proj_4_;\n            local_2_ = (_e104.y <= 1f);\n        }\n    } else {\n        {\n            local_2_ = false;\n        }\n    }\n    let _e109 = local_2_;\n    _e38_ = _e109;\n    let _e111 = _e38_;\n    if _e111 {\n        {\n            let _e112 = proj_4_;\n            local_3_ = (_e112.z <= 1f);\n        }\n    } else {\n        {\n            local_3_ = false;\n        }\n    }\n    let _e117 = local_3_;\n    _e45_ = _e117;\n    let _e119 = _e45_;\n    return _e119;\n}\n\nfn cleoCascadeCovering(viewDepth_2_: f32, worldPos_1_: vec3<f32>) -> i32 {\n    var viewDepth_2_1: f32;\n    var worldPos_1_1: vec3<f32>;\n    var layer_2_: i32 = 0i;\n    var i_7_: i32 = 0i;\n    var local_4_: bool = false;\n    var _e2_4: i32;\n    var _e4_: i32;\n    var loop_init_1_: bool = true;\n    var _e23_: i32;\n    var _e7_5: i32;\n    var _e10_: i32;\n    var _e15_: i32;\n    var _e16_1: bool;\n    var _e18_1: bool;\n    var _e20_1: i32;\n    var _e25_: i32;\n\n    viewDepth_2_1 = viewDepth_2_;\n    worldPos_1_1 = worldPos_1_;\n    let _e58 = viewDepth_2_1;\n    let _e59 = cleoCascadeFor(_e58);\n    _e2_4 = _e59;\n    let _e61 = _e2_4;\n    layer_2_ = _e61;\n    let _e62 = cleoLastLayer();\n    _e4_ = _e62;\n    loop {\n        if false {\n            break;\n        }\n        {\n            let _e68 = loop_init_1_;\n            if !(_e68) {\n                {\n                    let _e70 = i_7_;\n                    _e23_ = _e70;\n                    let _e72 = _e23_;\n                    i_7_ = (_e72 + 1i);\n                }\n            }\n            loop_init_1_ = false;\n            let _e76 = i_7_;\n            _e7_5 = _e76;\n            let _e78 = _e7_5;\n            if (_e78 < MAX_CASCADES) {\n                {\n                }\n            } else {\n                {\n                    break;\n                }\n            }\n            {\n                let _e80 = layer_2_;\n                _e10_ = _e80;\n                let _e82 = _e10_;\n                let _e83 = _e4_;\n                if !((_e82 >= _e83)) {\n                    {\n                        let _e86 = layer_2_;\n                        _e15_ = _e86;\n                        let _e88 = _e15_;\n                        let _e89 = worldPos_1_1;\n                        let _e90 = cleoCascadeContains(_e88, _e89);\n                        _e16_1 = _e90;\n                        let _e92 = _e16_1;\n                        local_4_ = _e92;\n                    }\n                } else {\n                    {\n                        local_4_ = true;\n                    }\n                }\n                let _e94 = local_4_;\n                _e18_1 = _e94;\n                let _e96 = _e18_1;\n                if _e96 {\n                    {\n                        break;\n                    }\n                }\n                let _e97 = layer_2_;\n                _e20_1 = _e97;\n                let _e99 = _e20_1;\n                layer_2_ = (_e99 + 1i);\n            }\n        }\n    }\n    let _e102 = layer_2_;\n    _e25_ = _e102;\n    let _e104 = _e25_;\n    return _e104;\n}\n\nfn cleoNormalOffsetShare(N: vec3<f32>, L: vec3<f32>) -> f32 {\n    var N_1: vec3<f32>;\n    var L_1: vec3<f32>;\n\n    N_1 = N;\n    L_1 = L;\n    let _e53 = N_1;\n    let _e54 = L_1;\n    return (1f - clamp(dot(_e53, _e54), 0f, 1f));\n}\n\nfn cleoCascadeToLight(layer_3_: i32) -> vec3<f32> {\n    var layer_3_1: i32;\n    var _e1_3: mat4x4<f32>;\n\n    layer_3_1 = layer_3_;\n    let _e50 = layer_3_1;\n    let _e51 = cleoCascadeMatrix(_e50);\n    _e1_3 = _e51;\n    let _e55 = _e1_3[0];\n    let _e59 = _e1_3[1];\n    let _e63 = _e1_3[2];\n    return -(normalize(vec3<f32>(_e55.z, _e59.z, _e63.z)));\n}\n\nfn cleoCascadeTap(uv: vec2<f32>, layer_4_: i32, refDepth: f32) -> f32 {\n    var uv_1: vec2<f32>;\n    var layer_4_1: i32;\n    var refDepth_1: f32;\n    var _e5_3: f32;\n\n    uv_1 = uv;\n    layer_4_1 = layer_4_;\n    refDepth_1 = refDepth;\n    let _e54 = uv_1;\n    let _e55 = layer_4_1;\n    let _e56 = refDepth_1;\n    let _e60 = vec4<f32>(_e54.x, _e54.y, f32(_e55), _e56);\n    let _e69 = textureSampleCompareLevel(u_shadowCascades_t, u_shadowCascades_s, _e60.xy, i32(_e60.z), _e60.w);\n    _e5_3 = _e69;\n    let _e71 = _e5_3;\n    return _e71;\n}\n\nfn cleoCascadeVisibility(layer_5_: i32, worldPos_2_: vec3<f32>, N_1_: vec3<f32>) -> f32 {\n    var layer_5_1: i32;\n    var worldPos_2_1: vec3<f32>;\n    var N_1_1: vec3<f32>;\n    var proj: vec3<f32> = vec3(0f);\n    var local_5_: bool = false;\n    var local_6_: bool = false;\n    var local_7_: bool = false;\n    var local_8_: bool = false;\n    var sum: f32 = 0f;\n    var x: i32 = -1i;\n    var y: i32 = 0i;\n    var i_8_: i32 = 0i;\n    var _e3_4: vec3<f32>;\n    var _e4_1: f32;\n    var _e7_6: f32;\n    var _e8_3: f32;\n    var p_1_: vec3<f32>;\n    var _e13_1: mat4x4<f32>;\n    var posLS_1_: vec4<f32>;\n    var _e22_: vec3<f32>;\n    var _e29_: f32;\n    var _e36_: f32;\n    var _e40_: bool;\n    var _e45_1: f32;\n    var _e49_: bool;\n    var _e54_: f32;\n    var _e58_: bool;\n    var _e63_: f32;\n    var _e67_: bool;\n    var _e70_: f32;\n    var _e73_: f32;\n    var _e74_: f32;\n    var refDepth_3_: f32;\n    var _e79_: f32;\n    var _e82_: vec3<f32>;\n    var _e84_: f32;\n    var _e87_: vec2<f32>;\n    var _e90_: f32;\n    var texStep: vec2<f32>;\n    var _e96_: i32;\n    var loop_init_2_: bool = true;\n    var _e125_: i32;\n    var _e101_: i32;\n    var loop_init_3_: bool;\n    var _e122_: i32;\n    var _e106_: i32;\n    var _e109_: f32;\n    var _e110_: vec3<f32>;\n    var _e112_: i32;\n    var _e114_: i32;\n    var _e119_: f32;\n    var _e127_: f32;\n    var _e130_: f32;\n    var rot: vec2<f32>;\n    var loop_init_4_: bool = true;\n    var _e164_: i32;\n    var _e136_: i32;\n    var _e139_: i32;\n    var _e140_: vec2<f32>;\n    var r: vec2<f32>;\n    var _e156_: f32;\n    var _e157_: vec3<f32>;\n    var _e161_: f32;\n    var _e166_: f32;\n\n    layer_5_1 = layer_5_;\n    worldPos_2_1 = worldPos_2_;\n    N_1_1 = N_1_;\n    let _e74 = layer_5_1;\n    let _e75 = cleoCascadeToLight(_e74);\n    _e3_4 = _e75;\n    let _e77 = N_1_1;\n    let _e78 = _e3_4;\n    let _e79 = cleoNormalOffsetShare(_e77, _e78);\n    _e4_1 = _e79;\n    let _e81 = global_1.u_shadow;\n    _e7_6 = _e81.u_shadowNormalBias;\n    let _e84 = layer_5_1;\n    let _e85 = cleoTexelSize(_e84);\n    _e8_3 = _e85;\n    let _e87 = worldPos_2_1;\n    let _e88 = N_1_1;\n    let _e89 = _e7_6;\n    let _e90 = _e8_3;\n    let _e92 = _e4_1;\n    p_1_ = (_e87 + (_e88 * ((_e89 * _e90) * _e92)));\n    let _e97 = layer_5_1;\n    let _e98 = cleoCascadeMatrix(_e97);\n    _e13_1 = _e98;\n    let _e100 = _e13_1;\n    let _e101 = p_1_;\n    posLS_1_ = (_e100 * vec4<f32>(_e101.x, _e101.y, _e101.z, 1f));\n    let _e109 = posLS_1_;\n    let _e111 = posLS_1_;\n    proj = (_e109.xyz / vec3(_e111.w));\n    let _e115 = proj;\n    _e22_ = _e115;\n    let _e117 = _e22_;\n    proj = ((_e117 * 0.5f) + vec3(0.5f));\n    let _e123 = proj;\n    _e29_ = _e123.x;\n    let _e126 = _e29_;\n    if !((_e126 < 0f)) {\n        {\n            let _e130 = proj;\n            _e36_ = _e130.x;\n            let _e133 = _e36_;\n            local_5_ = (_e133 > 1f);\n        }\n    } else {\n        {\n            local_5_ = true;\n        }\n    }\n    let _e137 = local_5_;\n    _e40_ = _e137;\n    let _e139 = _e40_;\n    if !(_e139) {\n        {\n            let _e141 = proj;\n            _e45_1 = _e141.y;\n            let _e144 = _e45_1;\n            local_6_ = (_e144 < 0f);\n        }\n    } else {\n        {\n            local_6_ = true;\n        }\n    }\n    let _e148 = local_6_;\n    _e49_ = _e148;\n    let _e150 = _e49_;\n    if !(_e150) {\n        {\n            let _e152 = proj;\n            _e54_ = _e152.y;\n            let _e155 = _e54_;\n            local_7_ = (_e155 > 1f);\n        }\n    } else {\n        {\n            local_7_ = true;\n        }\n    }\n    let _e159 = local_7_;\n    _e58_ = _e159;\n    let _e161 = _e58_;\n    if !(_e161) {\n        {\n            let _e163 = proj;\n            _e63_ = _e163.z;\n            let _e166 = _e63_;\n            local_8_ = (_e166 > 1f);\n        }\n    } else {\n        {\n            local_8_ = true;\n        }\n    }\n    let _e170 = local_8_;\n    _e67_ = _e170;\n    let _e172 = _e67_;\n    if _e172 {\n        {\n            return 1f;\n        }\n    }\n    let _e174 = proj;\n    _e70_ = _e174.z;\n    let _e177 = global_1.u_shadow;\n    _e73_ = _e177.u_shadowDepthBias;\n    let _e180 = layer_5_1;\n    let _e181 = cleoDepthScale(_e180);\n    _e74_ = _e181;\n    let _e183 = _e70_;\n    let _e184 = _e73_;\n    let _e185 = _e74_;\n    refDepth_3_ = (_e183 - (_e184 * _e185));\n    let _e189 = global_1.u_shadow;\n    _e79_ = _e189.u_shadowFilterRadius;\n    let _e192 = _e79_;\n    if (_e192 <= 0f) {\n        {\n            let _e195 = proj;\n            _e82_ = _e195;\n            let _e197 = _e82_;\n            let _e199 = layer_5_1;\n            let _e200 = refDepth_3_;\n            let _e201 = cleoCascadeTap(_e197.xy, _e199, _e200);\n            _e84_ = _e201;\n            let _e203 = _e84_;\n            return _e203;\n        }\n    }\n    let _e204 = global_1.u_shadow;\n    _e87_ = _e204.u_shadowTexel;\n    let _e207 = global_1.u_shadow;\n    _e90_ = _e207.u_shadowFilterRadius;\n    let _e210 = _e87_;\n    let _e211 = _e90_;\n    texStep = (_e210 * _e211);\n    let _e214 = global_1.u_shadow;\n    _e96_ = _e214.u_shadowFilterMode;\n    let _e217 = _e96_;\n    if (_e217 == 0i) {\n        {\n            loop {\n                if false {\n                    break;\n                }\n                {\n                    let _e224 = loop_init_2_;\n                    if !(_e224) {\n                        {\n                            let _e226 = x;\n                            _e125_ = _e226;\n                            let _e228 = _e125_;\n                            x = (_e228 + 1i);\n                        }\n                    }\n                    loop_init_2_ = false;\n                    let _e232 = x;\n                    _e101_ = _e232;\n                    let _e234 = _e101_;\n                    if (_e234 <= 1i) {\n                        {\n                        }\n                    } else {\n                        {\n                            break;\n                        }\n                    }\n                    {\n                        y = -1i;\n                        loop_init_3_ = true;\n                        loop {\n                            if false {\n                                break;\n                            }\n                            {\n                                let _e243 = loop_init_3_;\n                                if !(_e243) {\n                                    {\n                                        let _e245 = y;\n                                        _e122_ = _e245;\n                                        let _e247 = _e122_;\n                                        y = (_e247 + 1i);\n                                    }\n                                }\n                                loop_init_3_ = false;\n                                let _e251 = y;\n                                _e106_ = _e251;\n                                let _e253 = _e106_;\n                                if (_e253 <= 1i) {\n                                    {\n                                    }\n                                } else {\n                                    {\n                                        break;\n                                    }\n                                }\n                                {\n                                    let _e256 = sum;\n                                    _e109_ = _e256;\n                                    let _e258 = proj;\n                                    _e110_ = _e258;\n                                    let _e260 = x;\n                                    _e112_ = _e260;\n                                    let _e262 = y;\n                                    _e114_ = _e262;\n                                    let _e264 = _e110_;\n                                    let _e266 = _e112_;\n                                    let _e268 = _e114_;\n                                    let _e271 = texStep;\n                                    let _e274 = layer_5_1;\n                                    let _e275 = refDepth_3_;\n                                    let _e276 = cleoCascadeTap((_e264.xy + (vec2<f32>(f32(_e266), f32(_e268)) * _e271)), _e274, _e275);\n                                    _e119_ = _e276;\n                                    let _e278 = _e109_;\n                                    let _e279 = _e119_;\n                                    sum = (_e278 + _e279);\n                                }\n                            }\n                        }\n                    }\n                }\n            }\n            let _e281 = sum;\n            _e127_ = _e281;\n            let _e283 = _e127_;\n            return (_e283 / 9f);\n        }\n    }\n    let _e286 = cleoShadowRotation();\n    _e130_ = _e286;\n    let _e288 = _e130_;\n    let _e290 = _e130_;\n    rot = vec2<f32>(cos(_e288), sin(_e290));\n    loop {\n        if false {\n            break;\n        }\n        {\n            let _e298 = loop_init_4_;\n            if !(_e298) {\n                {\n                    let _e300 = i_8_;\n                    _e164_ = _e300;\n                    let _e302 = _e164_;\n                    i_8_ = (_e302 + 1i);\n                }\n            }\n            loop_init_4_ = false;\n            let _e306 = i_8_;\n            _e136_ = _e306;\n            let _e308 = _e136_;\n            if (_e308 < 16i) {\n                {\n                }\n            } else {\n                {\n                    break;\n                }\n            }\n            {\n                let _e311 = i_8_;\n                _e139_ = _e311;\n                let _e313 = _e139_;\n                let _e314 = cleoPoisson(_e313);\n                _e140_ = _e314;\n                let _e316 = _e140_;\n                let _e318 = rot;\n                let _e321 = _e140_;\n                let _e323 = rot;\n                let _e327 = _e140_;\n                let _e329 = rot;\n                let _e332 = _e140_;\n                let _e334 = rot;\n                r = vec2<f32>(((_e316.x * _e318.x) - (_e321.y * _e323.y)), ((_e327.x * _e329.y) + (_e332.y * _e334.x)));\n                let _e340 = sum;\n                _e156_ = _e340;\n                let _e342 = proj;\n                _e157_ = _e342;\n                let _e344 = _e157_;\n                let _e346 = r;\n                let _e347 = texStep;\n                let _e350 = layer_5_1;\n                let _e351 = refDepth_3_;\n                let _e352 = cleoCascadeTap((_e344.xy + (_e346 * _e347)), _e350, _e351);\n                _e161_ = _e352;\n                let _e354 = _e156_;\n                let _e355 = _e161_;\n                sum = (_e354 + _e355);\n            }\n        }\n    }\n    let _e357 = sum;\n    _e166_ = _e357;\n    let _e359 = _e166_;\n    return (_e359 / 16f);\n}\n\nfn cleoCloudHash(cell: vec3<f32>) -> f32 {\n    var cell_1: vec3<f32>;\n    var c_4: vec3<f32> = vec3(0f);\n    var _e5_4: vec3<f32>;\n    var _e6_: vec3<f32>;\n    var _e7_7: vec3<f32>;\n    var _e16_2: f32;\n    var _e18_2: f32;\n    var _e21_: f32;\n\n    cell_1 = cell;\n    let _e53 = cell_1;\n    c_4 = fract((_e53 * 0.1031f));\n    let _e57 = c_4;\n    _e5_4 = _e57;\n    let _e59 = c_4;\n    _e6_ = _e59;\n    let _e61 = c_4;\n    _e7_7 = _e61;\n    let _e63 = _e5_4;\n    let _e64 = _e6_;\n    let _e65 = _e7_7;\n    c_4 = (_e63 + vec3(dot(_e64, (_e65.zyx + vec3(31.32f)))));\n    let _e73 = c_4;\n    _e16_2 = _e73.x;\n    let _e76 = c_4;\n    _e18_2 = _e76.y;\n    let _e79 = c_4;\n    _e21_ = _e79.z;\n    let _e82 = _e16_2;\n    let _e83 = _e18_2;\n    let _e85 = _e21_;\n    return fract(((_e82 + _e83) * _e85));\n}\n\nfn cleoCloudWrap(i_9_: vec3<f32>, period: f32) -> vec3<f32> {\n    var i_9_1: vec3<f32>;\n    var period_1: f32;\n\n    i_9_1 = i_9_;\n    period_1 = period;\n    let _e52 = i_9_1;\n    let _e53 = period_1;\n    let _e54 = i_9_1;\n    let _e55 = period_1;\n    return (_e52 - (_e53 * floor((_e54 / vec3(_e55)))));\n}\n\nfn cleoCloudNoise(x_1_: vec3<f32>, period_1_: f32) -> f32 {\n    var x_1_1: vec3<f32>;\n    var period_1_1: f32;\n    var f: vec3<f32> = vec3(0f);\n    var i_11_: vec3<f32>;\n    var _e5_5: vec3<f32>;\n    var _e6_1: vec3<f32>;\n    var _e8_4: vec3<f32>;\n    var _e15_1: vec3<f32>;\n    var _e19_: vec3<f32>;\n    var _e24_1: f32;\n    var _e29_1: f32;\n    var _e31_1: f32;\n    var nx00_: f32;\n    var _e37_: f32;\n    var _e42_: f32;\n    var _e44_: f32;\n    var nx10_: f32;\n    var _e50_: f32;\n    var _e55_: f32;\n    var _e57_: f32;\n    var nx01_: f32;\n    var _e63_1: f32;\n    var _e68_: f32;\n    var _e70_1: f32;\n    var nx11_: f32;\n    var _e73_1: f32;\n    var _e76_: f32;\n    var _e79_1: f32;\n\n    x_1_1 = x_1_;\n    period_1_1 = period_1_;\n    let _e55 = x_1_1;\n    i_11_ = floor(_e55);\n    let _e58 = x_1_1;\n    f = fract(_e58);\n    let _e60 = f;\n    _e5_5 = _e60;\n    let _e62 = f;\n    _e6_1 = _e62;\n    let _e64 = f;\n    _e8_4 = _e64;\n    let _e66 = _e5_5;\n    let _e67 = _e6_1;\n    let _e72 = _e8_4;\n    f = ((_e66 * _e67) * (vec3(3f) - (2f * _e72)));\n    let _e76 = i_11_;\n    let _e77 = period_1_1;\n    let _e78 = cleoCloudWrap(_e76, _e77);\n    _e15_1 = _e78;\n    let _e80 = i_11_;\n    let _e84 = period_1_1;\n    let _e85 = cleoCloudWrap((_e80 + vec3(1f)), _e84);\n    _e19_ = _e85;\n    let _e87 = _e15_1;\n    let _e89 = _e15_1;\n    let _e91 = _e15_1;\n    let _e94 = cleoCloudHash(vec3<f32>(_e87.x, _e89.y, _e91.z));\n    _e24_1 = _e94;\n    let _e96 = _e19_;\n    let _e98 = _e15_1;\n    let _e100 = _e15_1;\n    let _e103 = cleoCloudHash(vec3<f32>(_e96.x, _e98.y, _e100.z));\n    _e29_1 = _e103;\n    let _e105 = f;\n    _e31_1 = _e105.x;\n    let _e108 = _e24_1;\n    let _e109 = _e29_1;\n    let _e110 = _e31_1;\n    nx00_ = mix(_e108, _e109, _e110);\n    let _e113 = _e15_1;\n    let _e115 = _e19_;\n    let _e117 = _e15_1;\n    let _e120 = cleoCloudHash(vec3<f32>(_e113.x, _e115.y, _e117.z));\n    _e37_ = _e120;\n    let _e122 = _e19_;\n    let _e124 = _e19_;\n    let _e126 = _e15_1;\n    let _e129 = cleoCloudHash(vec3<f32>(_e122.x, _e124.y, _e126.z));\n    _e42_ = _e129;\n    let _e131 = f;\n    _e44_ = _e131.x;\n    let _e134 = _e37_;\n    let _e135 = _e42_;\n    let _e136 = _e44_;\n    nx10_ = mix(_e134, _e135, _e136);\n    let _e139 = _e15_1;\n    let _e141 = _e15_1;\n    let _e143 = _e19_;\n    let _e146 = cleoCloudHash(vec3<f32>(_e139.x, _e141.y, _e143.z));\n    _e50_ = _e146;\n    let _e148 = _e19_;\n    let _e150 = _e15_1;\n    let _e152 = _e19_;\n    let _e155 = cleoCloudHash(vec3<f32>(_e148.x, _e150.y, _e152.z));\n    _e55_ = _e155;\n    let _e157 = f;\n    _e57_ = _e157.x;\n    let _e160 = _e50_;\n    let _e161 = _e55_;\n    let _e162 = _e57_;\n    nx01_ = mix(_e160, _e161, _e162);\n    let _e165 = _e15_1;\n    let _e167 = _e19_;\n    let _e169 = _e19_;\n    let _e172 = cleoCloudHash(vec3<f32>(_e165.x, _e167.y, _e169.z));\n    _e63_1 = _e172;\n    let _e174 = _e19_;\n    let _e176 = _e19_;\n    let _e178 = _e19_;\n    let _e181 = cleoCloudHash(vec3<f32>(_e174.x, _e176.y, _e178.z));\n    _e68_ = _e181;\n    let _e183 = f;\n    _e70_1 = _e183.x;\n    let _e186 = _e63_1;\n    let _e187 = _e68_;\n    let _e188 = _e70_1;\n    nx11_ = mix(_e186, _e187, _e188);\n    let _e191 = f;\n    _e73_1 = _e191.y;\n    let _e194 = f;\n    _e76_ = _e194.y;\n    let _e197 = f;\n    _e79_1 = _e197.z;\n    let _e200 = nx00_;\n    let _e201 = nx10_;\n    let _e202 = _e73_1;\n    let _e204 = nx01_;\n    let _e205 = nx11_;\n    let _e206 = _e76_;\n    let _e208 = _e79_1;\n    return mix(mix(_e200, _e201, _e202), mix(_e204, _e205, _e206), _e208);\n}\n\nfn cleoCloudBase(p: vec3<f32>) -> f32 {\n    var p_1: vec3<f32>;\n    var sum_1_: f32 = 0f;\n    var amp: f32 = 0.5f;\n    var norm: f32 = 0f;\n    var per: f32 = CLEO_CLOUD_PERIOD;\n    var i_10_: i32 = 0i;\n    var loop_init_5_: bool = true;\n    var _e34_: i32;\n    var _e11_2: i32;\n    var _e14_1: f32;\n    var _e15_2: f32;\n    var _e16_3: f32;\n    var _e20_2: f32;\n    var _e21_1: f32;\n    var _e24_2: f32;\n    var _e25_1: f32;\n    var _e27_: f32;\n    var _e30_: f32;\n    var _e36_1: f32;\n    var _e37_1: f32;\n\n    p_1 = p;\n    loop {\n        if false {\n            break;\n        }\n        {\n            let _e63 = loop_init_5_;\n            if !(_e63) {\n                {\n                    let _e65 = i_10_;\n                    _e34_ = _e65;\n                    let _e67 = _e34_;\n                    i_10_ = (_e67 + 1i);\n                }\n            }\n            loop_init_5_ = false;\n            let _e71 = i_10_;\n            _e11_2 = _e71;\n            let _e73 = _e11_2;\n            if (_e73 < 4i) {\n                {\n                }\n            } else {\n                {\n                    break;\n                }\n            }\n            {\n                let _e76 = sum_1_;\n                _e14_1 = _e76;\n                let _e78 = amp;\n                _e15_2 = _e78;\n                let _e80 = per;\n                _e16_3 = _e80;\n                let _e82 = per;\n                _e20_2 = _e82;\n                let _e84 = p_1;\n                let _e85 = _e16_3;\n                let _e88 = _e20_2;\n                let _e89 = cleoCloudNoise((_e84 * (_e85 / CLEO_CLOUD_PERIOD)), _e88);\n                _e21_1 = _e89;\n                let _e91 = _e14_1;\n                let _e92 = _e15_2;\n                let _e93 = _e21_1;\n                sum_1_ = (_e91 + (_e92 * _e93));\n                let _e96 = norm;\n                _e24_2 = _e96;\n                let _e98 = amp;\n                _e25_1 = _e98;\n                let _e100 = _e24_2;\n                let _e101 = _e25_1;\n                norm = (_e100 + _e101);\n                let _e103 = per;\n                _e27_ = _e103;\n                let _e105 = _e27_;\n                per = (_e105 * 2f);\n                let _e108 = amp;\n                _e30_ = _e108;\n                let _e110 = _e30_;\n                amp = (_e110 * 0.5f);\n            }\n        }\n    }\n    let _e113 = sum_1_;\n    _e36_1 = _e113;\n    let _e115 = norm;\n    _e37_1 = _e115;\n    let _e117 = _e36_1;\n    let _e118 = _e37_1;\n    return (_e117 / _e118);\n}\n\nfn cleoCloudHeightGradient(h: f32, cloudType: f32, anvilBias: f32) -> f32 {\n    var h_1: f32;\n    var cloudType_1: f32;\n    var anvilBias_1: f32;\n    var topEnd: f32;\n    var bottom: f32;\n    var top: f32;\n    var anvil: f32;\n\n    h_1 = h;\n    cloudType_1 = cloudType;\n    anvilBias_1 = anvilBias;\n    let _e56 = cloudType_1;\n    topEnd = mix(0.25f, 1f, _e56);\n    let _e61 = h_1;\n    bottom = smoothstep(0f, 0.12f, _e61);\n    let _e65 = topEnd;\n    let _e68 = topEnd;\n    let _e69 = h_1;\n    top = (1f - smoothstep((_e65 * 0.6f), _e68, _e69));\n    let _e74 = anvilBias_1;\n    let _e77 = h_1;\n    anvil = (1f + ((_e74 * smoothstep(0.5f, 1f, _e77)) * 1.5f));\n    let _e84 = bottom;\n    let _e85 = top;\n    let _e90 = anvil;\n    return (clamp((_e84 * _e85), 0f, 1f) * _e90);\n}\n\nfn cleoCloudDensityAt(worldPos_3_: vec3<f32>, toSun: vec3<f32>, h_1_: f32) -> f32 {\n    var worldPos_3_1: vec3<f32>;\n    var toSun_1: vec3<f32>;\n    var h_1_1: f32;\n    var slab: vec4<f32>;\n    var shape: vec4<f32>;\n    var t: f32;\n    var _e24_3: vec4<f32>;\n    var p_2_: vec3<f32>;\n    var _e29_2: f32;\n    var cov: f32;\n    var _e43_: f32;\n\n    worldPos_3_1 = worldPos_3_;\n    toSun_1 = toSun;\n    h_1_1 = h_1_;\n    let _e54 = global_1.u_shadow;\n    slab = _e54.u_cloudShadowSlab;\n    let _e57 = global_1.u_shadow;\n    shape = _e57.u_cloudShadowShape;\n    let _e60 = slab;\n    let _e62 = h_1_1;\n    let _e63 = slab;\n    let _e67 = worldPos_3_1;\n    let _e70 = toSun_1;\n    t = (((_e60.x + (_e62 * _e63.y)) - _e67.y) / _e70.y);\n    let _e74 = t;\n    if (_e74 <= 0f) {\n        {\n            return 0f;\n        }\n    }\n    let _e78 = global_1.u_shadow;\n    _e24_3 = _e78.u_cloudShadowWind;\n    let _e81 = worldPos_3_1;\n    let _e82 = toSun_1;\n    let _e83 = t;\n    let _e86 = _e24_3;\n    p_2_ = ((_e81 + (_e82 * _e83)) + _e86.xyz);\n    let _e90 = p_2_;\n    let _e91 = slab;\n    let _e94 = cleoCloudBase((_e90 * _e91.z));\n    _e29_2 = _e94;\n    let _e96 = slab;\n    let _e99 = h_1_1;\n    let _e100 = shape;\n    cov = clamp((_e96.w * (1f + ((_e99 * _e100.y) * 0.6f))), 0f, 1f);\n    let _e111 = h_1_1;\n    let _e112 = shape;\n    let _e114 = shape;\n    let _e116 = cleoCloudHeightGradient(_e111, _e112.x, _e114.y);\n    _e43_ = _e116;\n    let _e119 = cov;\n    let _e122 = _e29_2;\n    let _e124 = _e43_;\n    let _e129 = _e43_;\n    let _e131 = shape;\n    return ((clamp((smoothstep((1f - _e119), 1f, _e122) * _e124), 0f, 1f) * _e129) * _e131.z);\n}\n\nfn cleoCloudShadow(worldPos_4_: vec3<f32>) -> f32 {\n    var worldPos_4_1: vec3<f32>;\n    var local_9_: bool = false;\n    var sun: vec4<f32>;\n    var _e14_2: bool;\n    var _e19_1: f32;\n    var topEnd_1_: f32;\n    var _e26_: f32;\n    var _e30_1: f32;\n    var d_1_: f32;\n    var _e38_1: f32;\n    var transmittance: f32;\n\n    worldPos_4_1 = worldPos_4_;\n    let _e52 = global_1.u_shadow;\n    sun = _e52.u_cloudShadowSun;\n    let _e55 = sun;\n    if !((_e55.w <= 0f)) {\n        {\n            let _e60 = sun;\n            local_9_ = (_e60.y <= 0.01f);\n        }\n    } else {\n        {\n            local_9_ = true;\n        }\n    }\n    let _e65 = local_9_;\n    _e14_2 = _e65;\n    let _e67 = _e14_2;\n    if _e67 {\n        {\n            return 1f;\n        }\n    }\n    let _e69 = global_1.u_shadow;\n    _e19_1 = _e69.u_cloudShadowShape.x;\n    let _e75 = _e19_1;\n    topEnd_1_ = mix(0.25f, 1f, _e75);\n    let _e78 = worldPos_4_1;\n    let _e79 = sun;\n    let _e81 = topEnd_1_;\n    let _e84 = cleoCloudDensityAt(_e78, _e79.xyz, (_e81 * 0.3f));\n    _e26_ = _e84;\n    let _e86 = worldPos_4_1;\n    let _e87 = sun;\n    let _e89 = topEnd_1_;\n    let _e92 = cleoCloudDensityAt(_e86, _e87.xyz, (_e89 * 0.6f));\n    _e30_1 = _e92;\n    let _e95 = _e26_;\n    let _e96 = _e30_1;\n    d_1_ = (0.5f * (_e95 + _e96));\n    let _e100 = global_1.u_shadow;\n    _e38_1 = _e100.u_cloudShadowShape.w;\n    let _e104 = d_1_;\n    let _e106 = _e38_1;\n    let _e108 = sun;\n    transmittance = exp(((-(_e104) * _e106) / max(_e108.y, 0.2f)));\n    let _e116 = transmittance;\n    let _e117 = sun;\n    return mix(1f, _e116, _e117.w);\n}\n\nfn directionalShadow(worldPos_5_: vec3<f32>, N_2_: vec3<f32>, viewDepth_3_: f32) -> f32 {\n    var worldPos_5_1: vec3<f32>;\n    var N_2_1: vec3<f32>;\n    var viewDepth_3_1: f32;\n    var local_10_: bool = false;\n    var vis: f32 = 0f;\n    var local_11_: bool = false;\n    var nearD: f32 = 0f;\n    var local_12_: bool = false;\n    var _e5_6: i32;\n    var _e13_2: i32;\n    var _e17_: bool;\n    var _e18_3: f32;\n    var _e21_2: f32;\n    var _e24_4: f32;\n    var _e27_1: i32;\n    var _e28_: f32;\n    var _e32_: f32;\n    var _e37_2: i32;\n    var _e40_1: bool;\n    var _e41_: f32;\n    var _e48_: f32;\n    var _e51_: f32;\n    var _e52_1: f32;\n    var band: f32;\n    var t_1_: f32;\n    var _e69_: bool;\n    var _e71_: bool;\n    var _e72_: f32;\n    var _e75_: f32;\n    var _e77_: f32;\n    var _e82_1: f32;\n    var _e87_1: f32;\n\n    worldPos_5_1 = worldPos_5_;\n    N_2_1 = N_2_;\n    viewDepth_3_1 = viewDepth_3_;\n    let _e64 = global_1.u_shadow;\n    _e5_6 = _e64.u_shadowsEnabled;\n    let _e67 = _e5_6;\n    if !((_e67 == 0i)) {\n        {\n            let _e71 = global_1.u_shadow;\n            _e13_2 = _e71.u_cascadeCount;\n            let _e74 = _e13_2;\n            local_10_ = (_e74 <= 0i);\n        }\n    } else {\n        {\n            local_10_ = true;\n        }\n    }\n    let _e78 = local_10_;\n    _e17_ = _e78;\n    let _e80 = _e17_;\n    if _e80 {\n        {\n            let _e81 = worldPos_5_1;\n            let _e82 = cleoCloudShadow(_e81);\n            _e18_3 = _e82;\n            let _e85 = _e18_3;\n            return (1f - _e85);\n        }\n    }\n    let _e87 = viewDepth_3_1;\n    let _e88 = cleoShadowFade(_e87);\n    _e21_2 = _e88;\n    let _e90 = _e21_2;\n    if (_e90 <= 0f) {\n        {\n            let _e93 = worldPos_5_1;\n            let _e94 = cleoCloudShadow(_e93);\n            _e24_4 = _e94;\n            let _e97 = _e24_4;\n            return (1f - _e97);\n        }\n    }\n    let _e99 = viewDepth_3_1;\n    let _e100 = worldPos_5_1;\n    let _e101 = cleoCascadeCovering(_e99, _e100);\n    _e27_1 = _e101;\n    let _e103 = _e27_1;\n    let _e104 = worldPos_5_1;\n    let _e105 = N_2_1;\n    let _e106 = cleoCascadeVisibility(_e103, _e104, _e105);\n    _e28_ = _e106;\n    let _e108 = _e28_;\n    vis = _e108;\n    let _e109 = global_1.u_shadow;\n    _e32_ = _e109.u_cascadeBlend;\n    let _e112 = _e32_;\n    if (_e112 > 0f) {\n        {\n            let _e115 = cleoLastLayer();\n            _e37_2 = _e115;\n            let _e117 = _e27_1;\n            let _e118 = _e37_2;\n            local_11_ = (_e117 < _e118);\n        }\n    } else {\n        {\n            local_11_ = false;\n        }\n    }\n    let _e121 = local_11_;\n    _e40_1 = _e121;\n    let _e123 = _e40_1;\n    if _e123 {\n        {\n            let _e124 = _e27_1;\n            let _e125 = cleoSplit(_e124);\n            _e41_ = _e125;\n            let _e127 = _e27_1;\n            if (_e127 != 0i) {\n                {\n                    let _e130 = _e27_1;\n                    let _e133 = cleoSplit((_e130 - 1i));\n                    _e48_ = _e133;\n                    let _e135 = _e48_;\n                    nearD = _e135;\n                }\n            }\n            let _e136 = global_1.u_shadow;\n            _e51_ = _e136.u_cascadeBlend;\n            let _e139 = nearD;\n            _e52_1 = _e139;\n            let _e141 = _e51_;\n            let _e142 = _e41_;\n            let _e143 = _e52_1;\n            band = (_e141 * (_e142 - _e143));\n            let _e147 = band;\n            if (_e147 > 0f) {\n                {\n                    let _e150 = viewDepth_3_1;\n                    let _e151 = _e41_;\n                    let _e152 = band;\n                    let _e155 = band;\n                    t_1_ = clamp(((_e150 - (_e151 - _e152)) / _e155), 0f, 1f);\n                    let _e161 = t_1_;\n                    if (_e161 > 0f) {\n                        {\n                            let _e164 = _e27_1;\n                            let _e167 = worldPos_5_1;\n                            let _e168 = cleoCascadeContains((_e164 + 1i), _e167);\n                            _e69_ = _e168;\n                            let _e170 = _e69_;\n                            local_12_ = _e170;\n                        }\n                    } else {\n                        {\n                            local_12_ = false;\n                        }\n                    }\n                    let _e172 = local_12_;\n                    _e71_ = _e172;\n                    let _e174 = _e71_;\n                    if _e174 {\n                        {\n                            let _e175 = vis;\n                            _e72_ = _e175;\n                            let _e177 = _e27_1;\n                            let _e180 = worldPos_5_1;\n                            let _e181 = N_2_1;\n                            let _e182 = cleoCascadeVisibility((_e177 + 1i), _e180, _e181);\n                            _e75_ = _e182;\n                            let _e184 = _e72_;\n                            let _e185 = _e75_;\n                            let _e186 = t_1_;\n                            vis = mix(_e184, _e185, _e186);\n                        }\n                    }\n                }\n            }\n        }\n    }\n    let _e188 = vis;\n    _e77_ = _e188;\n    let _e190 = global_1.u_shadow;\n    _e82_1 = _e190.u_shadowStrength;\n    let _e193 = worldPos_5_1;\n    let _e194 = cleoCloudShadow(_e193);\n    _e87_1 = _e194;\n    let _e199 = _e77_;\n    let _e201 = _e82_1;\n    let _e203 = _e21_2;\n    let _e206 = _e87_1;\n    return (1f - ((1f - (((1f - _e199) * _e201) * _e203)) * _e206));\n}\n\nfn shadowVisibility(worldPos_6_: vec3<f32>, viewDepth_4_: f32) -> f32 {\n    var worldPos_6_1: vec3<f32>;\n    var viewDepth_4_1: f32;\n    var local_13_: bool = false;\n    var proj_1_: vec3<f32> = vec3(0f);\n    var local_14_: bool = false;\n    var local_15_: bool = false;\n    var local_16_: bool = false;\n    var local_17_: bool = false;\n    var _e4_2: i32;\n    var _e12_3: i32;\n    var _e16_4: bool;\n    var _e18_4: f32;\n    var _e22_1: i32;\n    var _e23_1: mat4x4<f32>;\n    var posLS_2_: vec4<f32>;\n    var _e32_1: vec3<f32>;\n    var _e39_: f32;\n    var _e46_: f32;\n    var _e50_1: bool;\n    var _e55_1: f32;\n    var _e59_: bool;\n    var _e64_: f32;\n    var _e68_1: bool;\n    var _e73_2: f32;\n    var _e77_1: bool;\n    var _e80_: f32;\n    var _e83_: f32;\n    var _e84_1: f32;\n    var refDepth_4_: f32;\n    var _e87_2: vec3<f32>;\n    var _e89_: f32;\n\n    worldPos_6_1 = worldPos_6_;\n    viewDepth_4_1 = viewDepth_4_;\n    let _e65 = global_1.u_shadow;\n    _e4_2 = _e65.u_shadowsEnabled;\n    let _e68 = _e4_2;\n    if !((_e68 == 0i)) {\n        {\n            let _e72 = global_1.u_shadow;\n            _e12_3 = _e72.u_cascadeCount;\n            let _e75 = _e12_3;\n            local_13_ = (_e75 <= 0i);\n        }\n    } else {\n        {\n            local_13_ = true;\n        }\n    }\n    let _e79 = local_13_;\n    _e16_4 = _e79;\n    let _e81 = _e16_4;\n    if _e81 {\n        {\n            return 1f;\n        }\n    }\n    let _e83 = viewDepth_4_1;\n    let _e84 = cleoShadowFade(_e83);\n    _e18_4 = _e84;\n    let _e86 = _e18_4;\n    if (_e86 <= 0f) {\n        {\n            return 1f;\n        }\n    }\n    let _e90 = viewDepth_4_1;\n    let _e91 = worldPos_6_1;\n    let _e92 = cleoCascadeCovering(_e90, _e91);\n    _e22_1 = _e92;\n    let _e94 = _e22_1;\n    let _e95 = cleoCascadeMatrix(_e94);\n    _e23_1 = _e95;\n    let _e97 = _e23_1;\n    let _e98 = worldPos_6_1;\n    posLS_2_ = (_e97 * vec4<f32>(_e98.x, _e98.y, _e98.z, 1f));\n    let _e106 = posLS_2_;\n    let _e108 = posLS_2_;\n    proj_1_ = (_e106.xyz / vec3(_e108.w));\n    let _e112 = proj_1_;\n    _e32_1 = _e112;\n    let _e114 = _e32_1;\n    proj_1_ = ((_e114 * 0.5f) + vec3(0.5f));\n    let _e120 = proj_1_;\n    _e39_ = _e120.x;\n    let _e123 = _e39_;\n    if !((_e123 < 0f)) {\n        {\n            let _e127 = proj_1_;\n            _e46_ = _e127.x;\n            let _e130 = _e46_;\n            local_14_ = (_e130 > 1f);\n        }\n    } else {\n        {\n            local_14_ = true;\n        }\n    }\n    let _e134 = local_14_;\n    _e50_1 = _e134;\n    let _e136 = _e50_1;\n    if !(_e136) {\n        {\n            let _e138 = proj_1_;\n            _e55_1 = _e138.y;\n            let _e141 = _e55_1;\n            local_15_ = (_e141 < 0f);\n        }\n    } else {\n        {\n            local_15_ = true;\n        }\n    }\n    let _e145 = local_15_;\n    _e59_ = _e145;\n    let _e147 = _e59_;\n    if !(_e147) {\n        {\n            let _e149 = proj_1_;\n            _e64_ = _e149.y;\n            let _e152 = _e64_;\n            local_16_ = (_e152 > 1f);\n        }\n    } else {\n        {\n            local_16_ = true;\n        }\n    }\n    let _e156 = local_16_;\n    _e68_1 = _e156;\n    let _e158 = _e68_1;\n    if !(_e158) {\n        {\n            let _e160 = proj_1_;\n            _e73_2 = _e160.z;\n            let _e163 = _e73_2;\n            local_17_ = (_e163 > 1f);\n        }\n    } else {\n        {\n            local_17_ = true;\n        }\n    }\n    let _e167 = local_17_;\n    _e77_1 = _e167;\n    let _e169 = _e77_1;\n    if _e169 {\n        {\n            return 1f;\n        }\n    }\n    let _e171 = proj_1_;\n    _e80_ = _e171.z;\n    let _e174 = global_1.u_shadow;\n    _e83_ = _e174.u_shadowDepthBias;\n    let _e177 = _e22_1;\n    let _e178 = cleoDepthScale(_e177);\n    _e84_1 = _e178;\n    let _e180 = _e80_;\n    let _e181 = _e83_;\n    let _e182 = _e84_1;\n    refDepth_4_ = (_e180 - (_e181 * _e182));\n    let _e186 = proj_1_;\n    _e87_2 = _e186;\n    let _e188 = _e87_2;\n    let _e190 = _e22_1;\n    let _e191 = refDepth_4_;\n    let _e192 = cleoCascadeTap(_e188.xy, _e190, _e191);\n    _e89_ = _e192;\n    let _e196 = _e89_;\n    let _e198 = _e18_4;\n    return (1f - ((1f - _e196) * _e198));\n}\n\nfn cleoSpotTap(uv_1_: vec2<f32>, layer_6_: i32, refDepth_1_: f32) -> f32 {\n    var uv_1_1: vec2<f32>;\n    var layer_6_1: i32;\n    var refDepth_1_1: f32;\n    var _e5_7: f32;\n\n    uv_1_1 = uv_1_;\n    layer_6_1 = layer_6_;\n    refDepth_1_1 = refDepth_1_;\n    let _e54 = uv_1_1;\n    let _e55 = layer_6_1;\n    let _e56 = refDepth_1_1;\n    let _e60 = vec4<f32>(_e54.x, _e54.y, f32(_e55), _e56);\n    let _e69 = textureSampleCompareLevel(u_spotShadows_t, u_spotShadows_s, _e60.xy, i32(_e60.z), _e60.w);\n    _e5_7 = _e69;\n    let _e71 = _e5_7;\n    return _e71;\n}\n\nfn spotShadow(layer_7_: i32, worldPos_7_: vec3<f32>, N_3_: vec3<f32>, lightPos: vec3<f32>) -> f32 {\n    var layer_7_1: i32;\n    var worldPos_7_1: vec3<f32>;\n    var N_3_1: vec3<f32>;\n    var lightPos_1: vec3<f32>;\n    var local_18_: bool = false;\n    var proj_2_: vec3<f32> = vec3(0f);\n    var local_19_: bool = false;\n    var local_20_: bool = false;\n    var local_21_: bool = false;\n    var local_22_: bool = false;\n    var sum_2_: f32 = 0f;\n    var x_2_: i32 = -1i;\n    var y_1_: i32 = 0i;\n    var _e6_2: i32;\n    var _e15_3: bool;\n    var toLight: vec3<f32>;\n    var L_1_: vec3<f32>;\n    var _e23_2: f32;\n    var texelWorld: f32;\n    var _e28_1: f32;\n    var _e30_2: f32;\n    var _e36_2: f32;\n    var p_3_: vec3<f32>;\n    var _e42_1: mat4x4<f32>;\n    var posLS_3_: vec4<f32>;\n    var _e55_2: vec3<f32>;\n    var _e62_: f32;\n    var _e69_1: f32;\n    var _e73_3: bool;\n    var _e78_: f32;\n    var _e82_2: bool;\n    var _e87_3: f32;\n    var _e91_: bool;\n    var _e96_1: f32;\n    var _e100_: bool;\n    var _e103_: f32;\n    var _e106_1: f32;\n    var refDepth_5_: f32;\n    var _e110_1: f32;\n    var _e113_: vec3<f32>;\n    var _e115_: f32;\n    var _e120_: f32;\n    var _e124_: vec2<f32>;\n    var _e127_1: f32;\n    var texStep_1_: vec2<f32>;\n    var loop_init_6_: bool = true;\n    var _e157_1: i32;\n    var _e133_: i32;\n    var loop_init_7_: bool;\n    var _e154_: i32;\n    var _e138_: i32;\n    var _e141_: f32;\n    var _e142_: vec3<f32>;\n    var _e144_: i32;\n    var _e146_: i32;\n    var _e151_: f32;\n    var _e159_: f32;\n    var _e166_1: f32;\n\n    layer_7_1 = layer_7_;\n    worldPos_7_1 = worldPos_7_;\n    N_3_1 = N_3_;\n    lightPos_1 = lightPos;\n    let _e76 = global_1.u_shadow;\n    _e6_2 = _e76.u_spotShadowsEnabled;\n    let _e79 = _e6_2;\n    if !((_e79 == 0i)) {\n        {\n            let _e83 = layer_7_1;\n            local_18_ = (_e83 < 0i);\n        }\n    } else {\n        {\n            local_18_ = true;\n        }\n    }\n    let _e87 = local_18_;\n    _e15_3 = _e87;\n    let _e89 = _e15_3;\n    if _e89 {\n        {\n            return 0f;\n        }\n    }\n    let _e91 = lightPos_1;\n    let _e92 = worldPos_7_1;\n    toLight = (_e91 - _e92);\n    let _e95 = toLight;\n    let _e96 = toLight;\n    L_1_ = (_e95 / vec3(max(length(_e96), 0.0001f)));\n    let _e103 = layer_7_1;\n    let _e104 = cleoSpotTexelScale(_e103);\n    _e23_2 = _e104;\n    let _e106 = _e23_2;\n    let _e107 = toLight;\n    texelWorld = (_e106 * length(_e107));\n    let _e111 = global_1.u_shadow;\n    _e28_1 = _e111.u_shadowNormalBias;\n    let _e114 = N_3_1;\n    let _e115 = L_1_;\n    let _e116 = cleoNormalOffsetShare(_e114, _e115);\n    _e30_2 = _e116;\n    let _e118 = global_1.u_shadow;\n    _e36_2 = _e118.u_shadowDepthBias;\n    let _e121 = worldPos_7_1;\n    let _e122 = N_3_1;\n    let _e123 = _e28_1;\n    let _e124 = texelWorld;\n    let _e126 = _e30_2;\n    let _e130 = L_1_;\n    let _e131 = _e36_2;\n    p_3_ = ((_e121 + (_e122 * ((_e123 * _e124) * _e126))) + (_e130 * _e131));\n    let _e135 = layer_7_1;\n    let _e138 = global_1.u_shadow.u_spotShadowMatrices[_e135];\n    _e42_1 = _e138;\n    let _e140 = _e42_1;\n    let _e141 = p_3_;\n    posLS_3_ = (_e140 * vec4<f32>(_e141.x, _e141.y, _e141.z, 1f));\n    let _e149 = posLS_3_;\n    if (_e149.w <= 0f) {\n        {\n            return 0f;\n        }\n    }\n    let _e154 = posLS_3_;\n    let _e156 = posLS_3_;\n    proj_2_ = (_e154.xyz / vec3(_e156.w));\n    let _e160 = proj_2_;\n    _e55_2 = _e160;\n    let _e162 = _e55_2;\n    proj_2_ = ((_e162 * 0.5f) + vec3(0.5f));\n    let _e168 = proj_2_;\n    _e62_ = _e168.x;\n    let _e171 = _e62_;\n    if !((_e171 < 0f)) {\n        {\n            let _e175 = proj_2_;\n            _e69_1 = _e175.x;\n            let _e178 = _e69_1;\n            local_19_ = (_e178 > 1f);\n        }\n    } else {\n        {\n            local_19_ = true;\n        }\n    }\n    let _e182 = local_19_;\n    _e73_3 = _e182;\n    let _e184 = _e73_3;\n    if !(_e184) {\n        {\n            let _e186 = proj_2_;\n            _e78_ = _e186.y;\n            let _e189 = _e78_;\n            local_20_ = (_e189 < 0f);\n        }\n    } else {\n        {\n            local_20_ = true;\n        }\n    }\n    let _e193 = local_20_;\n    _e82_2 = _e193;\n    let _e195 = _e82_2;\n    if !(_e195) {\n        {\n            let _e197 = proj_2_;\n            _e87_3 = _e197.y;\n            let _e200 = _e87_3;\n            local_21_ = (_e200 > 1f);\n        }\n    } else {\n        {\n            local_21_ = true;\n        }\n    }\n    let _e204 = local_21_;\n    _e91_ = _e204;\n    let _e206 = _e91_;\n    if !(_e206) {\n        {\n            let _e208 = proj_2_;\n            _e96_1 = _e208.z;\n            let _e211 = _e96_1;\n            local_22_ = (_e211 > 1f);\n        }\n    } else {\n        {\n            local_22_ = true;\n        }\n    }\n    let _e215 = local_22_;\n    _e100_ = _e215;\n    let _e217 = _e100_;\n    if _e217 {\n        {\n            return 0f;\n        }\n    }\n    let _e219 = proj_2_;\n    _e103_ = _e219.z;\n    let _e222 = global_1.u_shadow;\n    _e106_1 = _e222.u_spotShadowBias;\n    let _e225 = _e103_;\n    let _e226 = _e106_1;\n    refDepth_5_ = (_e225 - _e226);\n    let _e229 = global_1.u_shadow;\n    _e110_1 = _e229.u_shadowFilterRadius;\n    let _e232 = _e110_1;\n    if (_e232 <= 0f) {\n        {\n            let _e235 = proj_2_;\n            _e113_ = _e235;\n            let _e237 = _e113_;\n            let _e239 = layer_7_1;\n            let _e240 = refDepth_5_;\n            let _e241 = cleoSpotTap(_e237.xy, _e239, _e240);\n            _e115_ = _e241;\n            let _e243 = global_1.u_shadow;\n            _e120_ = _e243.u_shadowStrength;\n            let _e247 = _e115_;\n            let _e249 = _e120_;\n            return ((1f - _e247) * _e249);\n        }\n    }\n    let _e251 = global_1.u_shadow;\n    _e124_ = _e251.u_spotShadowTexel;\n    let _e254 = global_1.u_shadow;\n    _e127_1 = _e254.u_shadowFilterRadius;\n    let _e257 = _e124_;\n    let _e258 = _e127_1;\n    texStep_1_ = (_e257 * _e258);\n    loop {\n        if false {\n            break;\n        }\n        {\n            let _e265 = loop_init_6_;\n            if !(_e265) {\n                {\n                    let _e267 = x_2_;\n                    _e157_1 = _e267;\n                    let _e269 = _e157_1;\n                    x_2_ = (_e269 + 1i);\n                }\n            }\n            loop_init_6_ = false;\n            let _e273 = x_2_;\n            _e133_ = _e273;\n            let _e275 = _e133_;\n            if (_e275 <= 1i) {\n                {\n                }\n            } else {\n                {\n                    break;\n                }\n            }\n            {\n                y_1_ = -1i;\n                loop_init_7_ = true;\n                loop {\n                    if false {\n                        break;\n                    }\n                    {\n                        let _e284 = loop_init_7_;\n                        if !(_e284) {\n                            {\n                                let _e286 = y_1_;\n                                _e154_ = _e286;\n                                let _e288 = _e154_;\n                                y_1_ = (_e288 + 1i);\n                            }\n                        }\n                        loop_init_7_ = false;\n                        let _e292 = y_1_;\n                        _e138_ = _e292;\n                        let _e294 = _e138_;\n                        if (_e294 <= 1i) {\n                            {\n                            }\n                        } else {\n                            {\n                                break;\n                            }\n                        }\n                        {\n                            let _e297 = sum_2_;\n                            _e141_ = _e297;\n                            let _e299 = proj_2_;\n                            _e142_ = _e299;\n                            let _e301 = x_2_;\n                            _e144_ = _e301;\n                            let _e303 = y_1_;\n                            _e146_ = _e303;\n                            let _e305 = _e142_;\n                            let _e307 = _e144_;\n                            let _e309 = _e146_;\n                            let _e312 = texStep_1_;\n                            let _e315 = layer_7_1;\n                            let _e316 = refDepth_5_;\n                            let _e317 = cleoSpotTap((_e305.xy + (vec2<f32>(f32(_e307), f32(_e309)) * _e312)), _e315, _e316);\n                            _e151_ = _e317;\n                            let _e319 = _e141_;\n                            let _e320 = _e151_;\n                            sum_2_ = (_e319 + _e320);\n                        }\n                    }\n                }\n            }\n        }\n    }\n    let _e322 = sum_2_;\n    _e159_ = _e322;\n    let _e324 = global_1.u_shadow;\n    _e166_1 = _e324.u_shadowStrength;\n    let _e328 = _e159_;\n    let _e332 = _e166_1;\n    return ((1f - (_e328 / 9f)) * _e332);\n}\n\nfn cleoCubeFace(d: vec3<f32>) -> i32 {\n    var d_1: vec3<f32>;\n    var local_23_: bool = false;\n    var a: vec3<f32>;\n    var _e11_3: bool;\n    var local_3: i32;\n    var local_4: i32;\n    var local_5: i32;\n\n    d_1 = d;\n    let _e52 = d_1;\n    a = abs(_e52);\n    let _e55 = a;\n    let _e57 = a;\n    if (_e55.x >= _e57.y) {\n        {\n            let _e60 = a;\n            let _e62 = a;\n            local_23_ = (_e60.x >= _e62.z);\n        }\n    } else {\n        {\n            local_23_ = false;\n        }\n    }\n    let _e66 = local_23_;\n    _e11_3 = _e66;\n    let _e68 = _e11_3;\n    if _e68 {\n        {\n            let _e69 = d_1;\n            if (_e69.x > 0f) {\n                local_3 = 0i;\n            } else {\n                local_3 = 1i;\n            }\n            let _e76 = local_3;\n            return _e76;\n        }\n    }\n    let _e77 = a;\n    let _e79 = a;\n    if (_e77.y >= _e79.z) {\n        {\n            let _e82 = d_1;\n            if (_e82.y > 0f) {\n                local_4 = 2i;\n            } else {\n                local_4 = 3i;\n            }\n            let _e89 = local_4;\n            return _e89;\n        }\n    }\n    let _e90 = d_1;\n    if (_e90.z > 0f) {\n        local_5 = 4i;\n    } else {\n        local_5 = 5i;\n    }\n    let _e97 = local_5;\n    return _e97;\n}\n\nfn cleoPointTap(uv_2_: vec2<f32>, layer_8_: i32, refDepth_2_: f32) -> f32 {\n    var uv_2_1: vec2<f32>;\n    var layer_8_1: i32;\n    var refDepth_2_1: f32;\n    var _e5_8: f32;\n\n    uv_2_1 = uv_2_;\n    layer_8_1 = layer_8_;\n    refDepth_2_1 = refDepth_2_;\n    let _e54 = uv_2_1;\n    let _e55 = layer_8_1;\n    let _e56 = refDepth_2_1;\n    let _e60 = vec4<f32>(_e54.x, _e54.y, f32(_e55), _e56);\n    let _e69 = textureSampleCompareLevel(u_pointShadows_t, u_pointShadows_s, _e60.xy, i32(_e60.z), _e60.w);\n    _e5_8 = _e69;\n    let _e71 = _e5_8;\n    return _e71;\n}\n\nfn pointShadow(slot: i32, worldPos_8_: vec3<f32>, N_4_: vec3<f32>, lightPos_1_: vec3<f32>) -> f32 {\n    var slot_1: i32;\n    var worldPos_8_1: vec3<f32>;\n    var N_4_1: vec3<f32>;\n    var lightPos_1_1: vec3<f32>;\n    var local_24_: bool = false;\n    var local_25_: bool = false;\n    var proj_3_: vec3<f32> = vec3(0f);\n    var sum_3_: f32 = 0f;\n    var x_3_: i32 = -1i;\n    var y_2_: i32 = 0i;\n    var _e6_3: i32;\n    var _e15_4: bool;\n    var _e22_2: bool;\n    var toLight_1_: vec3<f32>;\n    var L_2_: vec3<f32>;\n    var _e32_2: f32;\n    var texelWorld_1_: f32;\n    var _e37_3: f32;\n    var _e39_1: f32;\n    var _e45_2: f32;\n    var p_4_: vec3<f32>;\n    var _e49_1: i32;\n    var layer_9_: i32;\n    var _e56_: mat4x4<f32>;\n    var posLS_4_: vec4<f32>;\n    var _e69_2: vec3<f32>;\n    var _e76_1: f32;\n    var _e81_: f32;\n    var _e84_2: f32;\n    var refDepth_6_: f32;\n    var _e88_: f32;\n    var _e91_1: vec3<f32>;\n    var _e93_: f32;\n    var _e98_: f32;\n    var _e102_: vec2<f32>;\n    var _e105_: f32;\n    var texStep_2_: vec2<f32>;\n    var loop_init_8_: bool = true;\n    var _e140_1: i32;\n    var _e111_: i32;\n    var loop_init_9_: bool;\n    var _e137_: i32;\n    var _e116_: i32;\n    var _e119_1: vec3<f32>;\n    var _e121_: i32;\n    var _e123_: i32;\n    var t_2_: vec2<f32>;\n    var _e133_1: f32;\n    var _e134_: f32;\n    var _e142_1: f32;\n    var _e149_: f32;\n\n    slot_1 = slot;\n    worldPos_8_1 = worldPos_8_;\n    N_4_1 = N_4_;\n    lightPos_1_1 = lightPos_1_;\n    let _e70 = global_1.u_shadow;\n    _e6_3 = _e70.u_pointShadowsEnabled;\n    let _e73 = _e6_3;\n    if !((_e73 == 0i)) {\n        {\n            let _e77 = slot_1;\n            local_24_ = (_e77 < 0i);\n        }\n    } else {\n        {\n            local_24_ = true;\n        }\n    }\n    let _e81 = local_24_;\n    _e15_4 = _e81;\n    let _e83 = _e15_4;\n    if !(_e83) {\n        {\n            let _e85 = slot_1;\n            local_25_ = (_e85 >= MAX_POINT_SHADOWS);\n        }\n    } else {\n        {\n            local_25_ = true;\n        }\n    }\n    let _e88 = local_25_;\n    _e22_2 = _e88;\n    let _e90 = _e22_2;\n    if _e90 {\n        {\n            return 0f;\n        }\n    }\n    let _e92 = lightPos_1_1;\n    let _e93 = worldPos_8_1;\n    toLight_1_ = (_e92 - _e93);\n    let _e96 = toLight_1_;\n    let _e97 = toLight_1_;\n    L_2_ = (_e96 / vec3(max(length(_e97), 0.0001f)));\n    let _e104 = global_1.u_shadow;\n    _e32_2 = _e104.u_pointShadowTexelScale;\n    let _e107 = _e32_2;\n    let _e108 = toLight_1_;\n    texelWorld_1_ = (_e107 * length(_e108));\n    let _e112 = global_1.u_shadow;\n    _e37_3 = _e112.u_shadowNormalBias;\n    let _e115 = N_4_1;\n    let _e116 = L_2_;\n    let _e117 = cleoNormalOffsetShare(_e115, _e116);\n    _e39_1 = _e117;\n    let _e119 = global_1.u_shadow;\n    _e45_2 = _e119.u_shadowDepthBias;\n    let _e122 = worldPos_8_1;\n    let _e123 = N_4_1;\n    let _e124 = _e37_3;\n    let _e125 = texelWorld_1_;\n    let _e127 = _e39_1;\n    let _e131 = L_2_;\n    let _e132 = _e45_2;\n    p_4_ = ((_e122 + (_e123 * ((_e124 * _e125) * _e127))) + (_e131 * _e132));\n    let _e136 = p_4_;\n    let _e137 = lightPos_1_1;\n    let _e139 = cleoCubeFace((_e136 - _e137));\n    _e49_1 = _e139;\n    let _e141 = slot_1;\n    let _e144 = _e49_1;\n    layer_9_ = ((_e141 * 6i) + _e144);\n    let _e147 = layer_9_;\n    let _e150 = global_1.u_shadow.u_pointShadowMatrices[_e147];\n    _e56_ = _e150;\n    let _e152 = _e56_;\n    let _e153 = p_4_;\n    posLS_4_ = (_e152 * vec4<f32>(_e153.x, _e153.y, _e153.z, 1f));\n    let _e161 = posLS_4_;\n    if (_e161.w <= 0f) {\n        {\n            return 0f;\n        }\n    }\n    let _e166 = posLS_4_;\n    let _e168 = posLS_4_;\n    proj_3_ = (_e166.xyz / vec3(_e168.w));\n    let _e172 = proj_3_;\n    _e69_2 = _e172;\n    let _e174 = _e69_2;\n    proj_3_ = ((_e174 * 0.5f) + vec3(0.5f));\n    let _e180 = proj_3_;\n    _e76_1 = _e180.z;\n    let _e183 = _e76_1;\n    if (_e183 > 1f) {\n        {\n            return 0f;\n        }\n    }\n    let _e187 = proj_3_;\n    _e81_ = _e187.z;\n    let _e190 = global_1.u_shadow;\n    _e84_2 = _e190.u_pointShadowBias;\n    let _e193 = _e81_;\n    let _e194 = _e84_2;\n    refDepth_6_ = (_e193 - _e194);\n    let _e197 = global_1.u_shadow;\n    _e88_ = _e197.u_shadowFilterRadius;\n    let _e200 = _e88_;\n    if (_e200 <= 0f) {\n        {\n            let _e203 = proj_3_;\n            _e91_1 = _e203;\n            let _e205 = _e91_1;\n            let _e207 = layer_9_;\n            let _e208 = refDepth_6_;\n            let _e209 = cleoPointTap(_e205.xy, _e207, _e208);\n            _e93_ = _e209;\n            let _e211 = global_1.u_shadow;\n            _e98_ = _e211.u_shadowStrength;\n            let _e215 = _e93_;\n            let _e217 = _e98_;\n            return ((1f - _e215) * _e217);\n        }\n    }\n    let _e219 = global_1.u_shadow;\n    _e102_ = _e219.u_pointShadowTexel;\n    let _e222 = global_1.u_shadow;\n    _e105_ = _e222.u_shadowFilterRadius;\n    let _e225 = _e102_;\n    let _e226 = _e105_;\n    texStep_2_ = (_e225 * _e226);\n    loop {\n        if false {\n            break;\n        }\n        {\n            let _e233 = loop_init_8_;\n            if !(_e233) {\n                {\n                    let _e235 = x_3_;\n                    _e140_1 = _e235;\n                    let _e237 = _e140_1;\n                    x_3_ = (_e237 + 1i);\n                }\n            }\n            loop_init_8_ = false;\n            let _e241 = x_3_;\n            _e111_ = _e241;\n            let _e243 = _e111_;\n            if (_e243 <= 1i) {\n                {\n                }\n            } else {\n                {\n                    break;\n                }\n            }\n            {\n                y_2_ = -1i;\n                loop_init_9_ = true;\n                loop {\n                    if false {\n                        break;\n                    }\n                    {\n                        let _e252 = loop_init_9_;\n                        if !(_e252) {\n                            {\n                                let _e254 = y_2_;\n                                _e137_ = _e254;\n                                let _e256 = _e137_;\n                                y_2_ = (_e256 + 1i);\n                            }\n                        }\n                        loop_init_9_ = false;\n                        let _e260 = y_2_;\n                        _e116_ = _e260;\n                        let _e262 = _e116_;\n                        if (_e262 <= 1i) {\n                            {\n                            }\n                        } else {\n                            {\n                                break;\n                            }\n                        }\n                        {\n                            let _e265 = proj_3_;\n                            _e119_1 = _e265;\n                            let _e267 = x_3_;\n                            _e121_ = _e267;\n                            let _e269 = y_2_;\n                            _e123_ = _e269;\n                            let _e271 = _e119_1;\n                            let _e273 = _e121_;\n                            let _e275 = _e123_;\n                            let _e278 = texStep_2_;\n                            t_2_ = clamp((_e271.xy + (vec2<f32>(f32(_e273), f32(_e275)) * _e278)), vec2(0f), vec2(1f));\n                            let _e287 = sum_3_;\n                            _e133_1 = _e287;\n                            let _e289 = t_2_;\n                            let _e290 = layer_9_;\n                            let _e291 = refDepth_6_;\n                            let _e292 = cleoPointTap(_e289, _e290, _e291);\n                            _e134_ = _e292;\n                            let _e294 = _e133_1;\n                            let _e295 = _e134_;\n                            sum_3_ = (_e294 + _e295);\n                        }\n                    }\n                }\n            }\n        }\n    }\n    let _e297 = sum_3_;\n    _e142_1 = _e297;\n    let _e299 = global_1.u_shadow;\n    _e149_ = _e299.u_shadowStrength;\n    let _e303 = _e142_1;\n    let _e307 = _e149_;\n    return ((1f - (_e303 / 9f)) * _e307);\n}\n\nfn cleoPunctualVisibility(spotLayer: i32, pointSlot: i32, worldPos_9_: vec3<f32>, N_5_: vec3<f32>, lightPos_2_: vec3<f32>) -> f32 {\n    var spotLayer_1: i32;\n    var pointSlot_1: i32;\n    var worldPos_9_1: vec3<f32>;\n    var N_5_1: vec3<f32>;\n    var lightPos_2_1: vec3<f32>;\n    var _e5_9: f32;\n    var _e6_4: f32;\n\n    spotLayer_1 = spotLayer;\n    pointSlot_1 = pointSlot;\n    worldPos_9_1 = worldPos_9_;\n    N_5_1 = N_5_;\n    lightPos_2_1 = lightPos_2_;\n    let _e58 = spotLayer_1;\n    let _e59 = worldPos_9_1;\n    let _e60 = N_5_1;\n    let _e61 = lightPos_2_1;\n    let _e62 = spotShadow(_e58, _e59, _e60, _e61);\n    _e5_9 = _e62;\n    let _e64 = pointSlot_1;\n    let _e65 = worldPos_9_1;\n    let _e66 = N_5_1;\n    let _e67 = lightPos_2_1;\n    let _e68 = pointShadow(_e64, _e65, _e66, _e67);\n    _e6_4 = _e68;\n    let _e71 = _e5_9;\n    let _e72 = _e6_4;\n    return (1f - max(_e71, _e72));\n}\n\nfn cascadeDebugTint(viewDepth_5_: f32) -> vec3<f32> {\n    var viewDepth_5_1: f32;\n    var _e1_4: f32;\n    var _e7_8: i32;\n    var _e10_1: i32;\n\n    viewDepth_5_1 = viewDepth_5_;\n    let _e50 = cleoShadowEnd();\n    _e1_4 = _e50;\n    let _e52 = viewDepth_5_1;\n    let _e53 = _e1_4;\n    if (_e52 >= _e53) {\n        {\n            return vec3<f32>(0.6f, 0.6f, 0.6f);\n        }\n    }\n    let _e59 = viewDepth_5_1;\n    let _e60 = cleoCascadeFor(_e59);\n    _e7_8 = _e60;\n    let _e62 = global_1.u_shadow;\n    _e10_1 = _e62.u_cascadeCount;\n    let _e65 = _e7_8;\n    let _e66 = _e10_1;\n    if (_e65 >= _e66) {\n        {\n            return vec3<f32>(1f, 0.35f, 1f);\n        }\n    }\n    let _e72 = _e7_8;\n    if (_e72 == 0i) {\n        {\n            return vec3<f32>(1f, 0.35f, 0.35f);\n        }\n    }\n    let _e79 = _e7_8;\n    if (_e79 == 1i) {\n        {\n            return vec3<f32>(0.35f, 1f, 0.35f);\n        }\n    }\n    let _e86 = _e7_8;\n    if (_e86 == 2i) {\n        {\n            return vec3<f32>(0.35f, 0.55f, 1f);\n        }\n    }\n    return vec3<f32>(1f, 0.95f, 0.35f);\n}\n\nfn cleoViewDepth() -> f32 {\n    let _e48 = global.u_view;\n    let _e49 = fragPos_3;\n    return -((_e48 * vec4<f32>(_e49.x, _e49.y, _e49.z, 1f)).z);\n}\n\nfn shadowCalculation() -> f32 {\n    let _e48 = fragPos_3;\n    let _e49 = getNormal();\n    let _e50 = cleoViewDepth();\n    let _e51 = directionalShadow(_e48, _e49, _e50);\n    return _e51;\n}\n\nfn shadowCalculation_1(ignored: vec4<f32>) -> f32 {\n    var ignored_1: vec4<f32>;\n\n    ignored_1 = ignored;\n    let _e50 = shadowCalculation();\n    return _e50;\n}\n\nfn skyIrradiance(sky: SkyLight, n: vec3<f32>) -> vec3<f32> {\n    var sky_1: SkyLight;\n    var n_1: vec3<f32>;\n    var e: vec3<f32> = vec3(0f);\n    var x_1: f32;\n    var y_1: f32;\n    var z: f32;\n    var L00_: vec3<f32>;\n    var L1m1_: vec3<f32>;\n    var L10_: vec3<f32>;\n    var L11_: vec3<f32>;\n    var L2m2_: vec3<f32>;\n    var L2m1_: vec3<f32>;\n    var L20_: vec3<f32>;\n    var L21_: vec3<f32>;\n    var L22_: vec3<f32>;\n    var _e77_2: vec3<f32>;\n\n    sky_1 = sky;\n    n_1 = n;\n    let _e65 = sky_1;\n    if (_e65.enabled == 0i) {\n        {\n            return vec3(0f);\n        }\n    }\n    let _e71 = n_1;\n    x_1 = _e71.x;\n    let _e74 = n_1;\n    y_1 = _e74.y;\n    let _e77 = n_1;\n    z = _e77.z;\n    let _e83 = sky_1.sh[0];\n    L00_ = _e83.xyz;\n    let _e89 = sky_1.sh[1];\n    L1m1_ = _e89.xyz;\n    let _e95 = sky_1.sh[2];\n    L10_ = _e95.xyz;\n    let _e101 = sky_1.sh[3];\n    L11_ = _e101.xyz;\n    let _e107 = sky_1.sh[4];\n    L2m2_ = _e107.xyz;\n    let _e113 = sky_1.sh[5];\n    L2m1_ = _e113.xyz;\n    let _e119 = sky_1.sh[6];\n    L20_ = _e119.xyz;\n    let _e125 = sky_1.sh[7];\n    L21_ = _e125.xyz;\n    let _e131 = sky_1.sh[8];\n    L22_ = _e131.xyz;\n    let _e135 = L00_;\n    let _e140 = L11_;\n    let _e141 = x_1;\n    let _e143 = L1m1_;\n    let _e144 = y_1;\n    let _e147 = L10_;\n    let _e148 = z;\n    let _e154 = L20_;\n    let _e156 = z;\n    let _e157 = z;\n    let _e162 = L20_;\n    let _e166 = L22_;\n    let _e168 = x_1;\n    let _e169 = x_1;\n    let _e171 = y_1;\n    let _e172 = y_1;\n    let _e180 = L2m2_;\n    let _e181 = x_1;\n    let _e182 = y_1;\n    let _e185 = L21_;\n    let _e186 = x_1;\n    let _e187 = z;\n    let _e191 = L2m1_;\n    let _e192 = y_1;\n    let _e193 = z;\n    e = ((((((0.886227f * _e135) + (1.023328f * (((_e140 * _e141) + (_e143 * _e144)) + (_e147 * _e148)))) + ((0.743125f * _e154) * (_e156 * _e157))) - (0.247708f * _e162)) + ((0.429043f * _e166) * ((_e168 * _e169) - (_e171 * _e172)))) + (0.858086f * (((_e180 * (_e181 * _e182)) + (_e185 * (_e186 * _e187))) + (_e191 * (_e192 * _e193)))));\n    let _e199 = e;\n    _e77_2 = _e199;\n    let _e201 = _e77_2;\n    let _e205 = sky_1;\n    return (max(_e201, vec3(0f)) * (_e205.intensity / PI));\n}\n\nfn D_GGX(NoH: f32, alpha: f32) -> f32 {\n    var NoH_1: f32;\n    var alpha_1: f32;\n    var a2_: f32;\n    var f_1: f32;\n\n    NoH_1 = NoH;\n    alpha_1 = alpha;\n    let _e62 = alpha_1;\n    let _e63 = alpha_1;\n    a2_ = (_e62 * _e63);\n    let _e66 = NoH_1;\n    let _e67 = a2_;\n    let _e69 = NoH_1;\n    let _e71 = NoH_1;\n    f_1 = ((((_e66 * _e67) - _e69) * _e71) + 1f);\n    let _e76 = a2_;\n    let _e77 = f_1;\n    let _e79 = f_1;\n    return (_e76 / ((PI * _e77) * _e79));\n}\n\nfn V_SmithGGXCorrelated(NoV: f32, NoL: f32, alpha_1_: f32) -> f32 {\n    var NoV_1: f32;\n    var NoL_1: f32;\n    var alpha_1_1: f32;\n    var a2_1_: f32;\n    var GGXV: f32;\n    var GGXL: f32;\n\n    NoV_1 = NoV;\n    NoL_1 = NoL;\n    alpha_1_1 = alpha_1_;\n    let _e64 = alpha_1_1;\n    let _e65 = alpha_1_1;\n    a2_1_ = (_e64 * _e65);\n    let _e68 = NoL_1;\n    let _e69 = NoV_1;\n    let _e70 = NoV_1;\n    let _e73 = a2_1_;\n    let _e76 = a2_1_;\n    GGXV = (_e68 * sqrt((((_e69 * _e70) * (1f - _e73)) + _e76)));\n    let _e81 = NoV_1;\n    let _e82 = NoL_1;\n    let _e83 = NoL_1;\n    let _e86 = a2_1_;\n    let _e89 = a2_1_;\n    GGXL = (_e81 * sqrt((((_e82 * _e83) * (1f - _e86)) + _e89)));\n    let _e95 = GGXV;\n    let _e96 = GGXL;\n    return (0.5f / max((_e95 + _e96), 0.00001f));\n}\n\nfn Fd_Burley(NoV_1_: f32, NoL_1_: f32, LoH: f32, roughness: f32) -> f32 {\n    var NoV_1_1: f32;\n    var NoL_1_1: f32;\n    var LoH_1: f32;\n    var roughness_1: f32;\n    var f90_: f32;\n    var lightScatter: f32;\n    var viewScatter: f32;\n\n    NoV_1_1 = NoV_1_;\n    NoL_1_1 = NoL_1_;\n    LoH_1 = LoH;\n    roughness_1 = roughness;\n    let _e68 = roughness_1;\n    let _e70 = LoH_1;\n    let _e72 = LoH_1;\n    f90_ = (0.5f + (((2f * _e68) * _e70) * _e72));\n    let _e77 = f90_;\n    let _e81 = NoL_1_1;\n    lightScatter = (1f + ((_e77 - 1f) * pow((1f - _e81), 5f)));\n    let _e89 = f90_;\n    let _e93 = NoV_1_1;\n    viewScatter = (1f + ((_e89 - 1f) * pow((1f - _e93), 5f)));\n    let _e100 = lightScatter;\n    let _e101 = viewScatter;\n    return ((_e100 * _e101) * 0.31830987f);\n}\n\nfn EnvBRDFApprox(NoV_2_: f32, roughness_1_: f32) -> vec2<f32> {\n    var NoV_2_1: f32;\n    var roughness_1_1: f32;\n    var c0_: vec4<f32> = vec4<f32>(-1f, -0.0275f, -0.572f, 0.022f);\n    var c1_: vec4<f32> = vec4<f32>(1f, 0.0425f, 1.04f, -0.04f);\n    var r_1: vec4<f32>;\n    var a004_: f32;\n\n    NoV_2_1 = NoV_2_;\n    roughness_1_1 = roughness_1_;\n    let _e78 = roughness_1_1;\n    let _e79 = c0_;\n    let _e81 = c1_;\n    r_1 = ((_e78 * _e79) + _e81);\n    let _e84 = r_1;\n    let _e86 = r_1;\n    let _e91 = NoV_2_1;\n    let _e95 = r_1;\n    let _e98 = r_1;\n    a004_ = ((min((_e84.x * _e86.x), exp2((-9.28f * _e91))) * _e95.x) + _e98.y);\n    let _e106 = a004_;\n    let _e108 = r_1;\n    return ((vec2<f32>(-1.04f, 1.04f) * _e106) + _e108.zw);\n}\n\nfn energyCompensation(f0_: vec3<f32>, NoV_3_: f32, roughness_2_: f32) -> vec3<f32> {\n    var f0_1: vec3<f32>;\n    var NoV_3_1: f32;\n    var roughness_2_1: f32;\n    var _e3_5: vec2<f32>;\n    var singleScatter: f32;\n\n    f0_1 = f0_;\n    NoV_3_1 = NoV_3_;\n    roughness_2_1 = roughness_2_;\n    let _e64 = NoV_3_1;\n    let _e65 = roughness_2_1;\n    let _e66 = EnvBRDFApprox(_e64, _e65);\n    _e3_5 = _e66;\n    let _e68 = _e3_5;\n    let _e70 = _e3_5;\n    singleScatter = max((_e68.x + _e70.y), 0.0001f);\n    let _e78 = f0_1;\n    let _e80 = singleScatter;\n    return (vec3(1f) + (_e78 * ((1f / _e80) - 1f)));\n}\n\nfn computeSpecularAO(NoV_4_: f32, ao: f32, roughness_3_: f32) -> f32 {\n    var NoV_4_1: f32;\n    var ao_1: f32;\n    var roughness_3_1: f32;\n\n    NoV_4_1 = NoV_4_;\n    ao_1 = ao;\n    roughness_3_1 = roughness_3_;\n    let _e64 = NoV_4_1;\n    let _e65 = ao_1;\n    let _e69 = roughness_3_1;\n    let _e77 = ao_1;\n    return clamp(((pow((_e64 + _e65), exp2(((-16f * _e69) - 1f))) - 1f) + _e77), 0f, 1f);\n}\n\nfn horizonOcclusion(R: vec3<f32>, Ng: vec3<f32>) -> f32 {\n    var R_1: vec3<f32>;\n    var Ng_1: vec3<f32>;\n    var horizon: f32;\n\n    R_1 = R;\n    Ng_1 = Ng;\n    let _e63 = R_1;\n    let _e64 = Ng_1;\n    horizon = clamp((1f + (HORIZON_FADE * dot(_e63, _e64))), 0f, 1f);\n    let _e72 = horizon;\n    let _e73 = horizon;\n    return (_e72 * _e73);\n}\n\nfn DistributionGGX(N_2: vec3<f32>, H: vec3<f32>, roughness_4_: f32) -> f32 {\n    var N_3: vec3<f32>;\n    var H_1: vec3<f32>;\n    var roughness_4_1: f32;\n    var denom: f32 = 0f;\n    var a_1: f32;\n    var a2_2_: f32;\n    var NdotH: f32;\n    var NdotH2_: f32;\n    var _e16_5: f32;\n    var _e18_5: f32;\n    var _e20_3: f32;\n\n    N_3 = N_2;\n    H_1 = H;\n    roughness_4_1 = roughness_4_;\n    let _e66 = roughness_4_1;\n    let _e67 = roughness_4_1;\n    a_1 = (_e66 * _e67);\n    let _e70 = a_1;\n    let _e71 = a_1;\n    a2_2_ = (_e70 * _e71);\n    let _e74 = N_3;\n    let _e75 = H_1;\n    NdotH = max(dot(_e74, _e75), 0f);\n    let _e80 = NdotH;\n    let _e81 = NdotH;\n    NdotH2_ = (_e80 * _e81);\n    let _e84 = NdotH2_;\n    let _e85 = a2_2_;\n    denom = ((_e84 * (_e85 - 1f)) + 1f);\n    let _e91 = denom;\n    _e16_5 = _e91;\n    let _e93 = denom;\n    _e18_5 = _e93;\n    let _e95 = _e16_5;\n    let _e97 = _e18_5;\n    denom = ((PI * _e95) * _e97);\n    let _e99 = denom;\n    _e20_3 = _e99;\n    let _e101 = a2_2_;\n    let _e102 = _e20_3;\n    return (_e101 / _e102);\n}\n\nfn GeometrySchlickGGX(NdotV: f32, roughness_5_: f32) -> f32 {\n    var NdotV_1: f32;\n    var roughness_5_1: f32;\n    var r_1_: f32;\n    var k: f32;\n\n    NdotV_1 = NdotV;\n    roughness_5_1 = roughness_5_;\n    let _e62 = roughness_5_1;\n    r_1_ = (_e62 + 1f);\n    let _e66 = r_1_;\n    let _e67 = r_1_;\n    k = ((_e66 * _e67) / 8f);\n    let _e72 = NdotV_1;\n    let _e73 = NdotV_1;\n    let _e75 = k;\n    let _e78 = k;\n    return (_e72 / ((_e73 * (1f - _e75)) + _e78));\n}\n\nfn GeometrySmith(N_1_2: vec3<f32>, V: vec3<f32>, L_2: vec3<f32>, roughness_6_: f32) -> f32 {\n    var N_1_3: vec3<f32>;\n    var V_1: vec3<f32>;\n    var L_3: vec3<f32>;\n    var roughness_6_1: f32;\n    var _e7_9: f32;\n    var _e11_4: f32;\n\n    N_1_3 = N_1_2;\n    V_1 = V;\n    L_3 = L_2;\n    roughness_6_1 = roughness_6_;\n    let _e66 = N_1_3;\n    let _e67 = V_1;\n    let _e71 = roughness_6_1;\n    let _e72 = GeometrySchlickGGX(max(dot(_e66, _e67), 0f), _e71);\n    _e7_9 = _e72;\n    let _e74 = N_1_3;\n    let _e75 = L_3;\n    let _e79 = roughness_6_1;\n    let _e80 = GeometrySchlickGGX(max(dot(_e74, _e75), 0f), _e79);\n    _e11_4 = _e80;\n    let _e82 = _e11_4;\n    let _e83 = _e7_9;\n    return (_e82 * _e83);\n}\n\nfn fresnelSchlick(cosTheta: f32, F0_: vec3<f32>) -> vec3<f32> {\n    var cosTheta_1: f32;\n    var F0_1: vec3<f32>;\n\n    cosTheta_1 = cosTheta;\n    F0_1 = F0_;\n    let _e62 = F0_1;\n    let _e65 = F0_1;\n    let _e68 = cosTheta_1;\n    return (_e62 + ((vec3(1f) - _e65) * pow((1f - _e68), 5f)));\n}\n\nfn fresnelSchlickRoughness(cosTheta_1_: f32, F0_1_: vec3<f32>, roughness_7_: f32) -> vec3<f32> {\n    var cosTheta_1_1: f32;\n    var F0_1_1: vec3<f32>;\n    var roughness_7_1: f32;\n\n    cosTheta_1_1 = cosTheta_1_;\n    F0_1_1 = F0_1_;\n    roughness_7_1 = roughness_7_;\n    let _e64 = F0_1_1;\n    let _e66 = roughness_7_1;\n    let _e69 = F0_1_1;\n    let _e71 = F0_1_1;\n    let _e74 = cosTheta_1_1;\n    return (_e64 + ((max(vec3((1f - _e66)), _e69) - _e71) * pow((1f - _e74), 5f)));\n}\n\nfn shadeSurface(N_2_2: vec3<f32>, V_1_: vec3<f32>, albedo: vec3<f32>, metallic: f32, roughness_8_: f32, diffuseDir: vec3<f32>, specularDir: vec3<f32>, specularScale: f32, radiance: vec3<f32>) -> vec3<f32> {\n    var N_2_3: vec3<f32>;\n    var V_1_1: vec3<f32>;\n    var albedo_1: vec3<f32>;\n    var metallic_1: f32;\n    var roughness_8_1: f32;\n    var diffuseDir_1: vec3<f32>;\n    var specularDir_1: vec3<f32>;\n    var specularScale_1: f32;\n    var radiance_1: vec3<f32>;\n    var NoV_5_: f32;\n    var perceptual: f32;\n    var alpha_5_: f32;\n    var f0_1_: vec3<f32>;\n    var Hs: vec3<f32>;\n    var NoLs: f32;\n    var NoH_1_: f32;\n    var LoHs: f32;\n    var _e26_1: vec3<f32>;\n    var _e27_2: f32;\n    var _e28_2: f32;\n    var _e31_2: vec3<f32>;\n    var Fr: vec3<f32>;\n    var Hd: vec3<f32>;\n    var NoLd: f32;\n    var LoHd: f32;\n    var _e43_1: f32;\n    var Fd: vec3<f32>;\n\n    N_2_3 = N_2_2;\n    V_1_1 = V_1_;\n    albedo_1 = albedo;\n    metallic_1 = metallic;\n    roughness_8_1 = roughness_8_;\n    diffuseDir_1 = diffuseDir;\n    specularDir_1 = specularDir;\n    specularScale_1 = specularScale;\n    radiance_1 = radiance;\n    let _e76 = N_2_3;\n    let _e77 = V_1_1;\n    NoV_5_ = max(dot(_e76, _e77), 0.0001f);\n    let _e82 = roughness_8_1;\n    perceptual = max(_e82, MIN_PERCEPTUAL_ROUGHNESS);\n    let _e85 = perceptual;\n    let _e86 = perceptual;\n    alpha_5_ = (_e85 * _e86);\n    let _e91 = albedo_1;\n    let _e92 = metallic_1;\n    f0_1_ = mix(vec3(0.04f), _e91, vec3(_e92));\n    let _e96 = V_1_1;\n    let _e97 = specularDir_1;\n    Hs = normalize((_e96 + _e97));\n    let _e101 = N_2_3;\n    let _e102 = specularDir_1;\n    NoLs = clamp(dot(_e101, _e102), 0f, 1f);\n    let _e108 = N_2_3;\n    let _e109 = Hs;\n    NoH_1_ = clamp(dot(_e108, _e109), 0f, 1f);\n    let _e115 = specularDir_1;\n    let _e116 = Hs;\n    LoHs = clamp(dot(_e115, _e116), 0f, 1f);\n    let _e122 = LoHs;\n    let _e123 = f0_1_;\n    let _e124 = fresnelSchlick(_e122, _e123);\n    _e26_1 = _e124;\n    let _e126 = NoH_1_;\n    let _e127 = alpha_5_;\n    let _e128 = D_GGX(_e126, _e127);\n    _e27_2 = _e128;\n    let _e130 = NoV_5_;\n    let _e131 = NoLs;\n    let _e132 = alpha_5_;\n    let _e133 = V_SmithGGXCorrelated(_e130, _e131, _e132);\n    _e28_2 = _e133;\n    let _e135 = f0_1_;\n    let _e136 = NoV_5_;\n    let _e137 = perceptual;\n    let _e138 = energyCompensation(_e135, _e136, _e137);\n    _e31_2 = _e138;\n    let _e140 = _e27_2;\n    let _e141 = _e28_2;\n    let _e143 = _e26_1;\n    let _e145 = _e31_2;\n    let _e147 = specularScale_1;\n    Fr = ((((_e140 * _e141) * _e143) * _e145) * _e147);\n    let _e150 = V_1_1;\n    let _e151 = diffuseDir_1;\n    Hd = normalize((_e150 + _e151));\n    let _e155 = N_2_3;\n    let _e156 = diffuseDir_1;\n    NoLd = clamp(dot(_e155, _e156), 0f, 1f);\n    let _e162 = diffuseDir_1;\n    let _e163 = Hd;\n    LoHd = clamp(dot(_e162, _e163), 0f, 1f);\n    let _e169 = NoV_5_;\n    let _e170 = NoLd;\n    let _e171 = LoHd;\n    let _e172 = perceptual;\n    let _e173 = Fd_Burley(_e169, _e170, _e171, _e172);\n    _e43_1 = _e173;\n    let _e175 = albedo_1;\n    let _e177 = metallic_1;\n    let _e180 = _e43_1;\n    Fd = ((_e175 * (1f - _e177)) * _e180);\n    let _e183 = Fd;\n    let _e184 = NoLd;\n    let _e186 = Fr;\n    let _e187 = NoLs;\n    let _e190 = radiance_1;\n    return (((_e183 * _e184) + (_e186 * _e187)) * _e190);\n}\n\nfn accumulateLight(N_3_2: vec3<f32>, V_2_: vec3<f32>, albedo_1_: vec3<f32>, metallic_1_: f32, roughness_9_: f32, lightDir: vec3<f32>, radiance_1_: vec3<f32>) -> vec3<f32> {\n    var N_3_3: vec3<f32>;\n    var V_2_1: vec3<f32>;\n    var albedo_1_1: vec3<f32>;\n    var metallic_1_1: f32;\n    var roughness_9_1: f32;\n    var lightDir_1: vec3<f32>;\n    var radiance_1_1: vec3<f32>;\n    var _e8_5: vec3<f32>;\n\n    N_3_3 = N_3_2;\n    V_2_1 = V_2_;\n    albedo_1_1 = albedo_1_;\n    metallic_1_1 = metallic_1_;\n    roughness_9_1 = roughness_9_;\n    lightDir_1 = lightDir;\n    radiance_1_1 = radiance_1_;\n    let _e72 = N_3_3;\n    let _e73 = V_2_1;\n    let _e74 = albedo_1_1;\n    let _e75 = metallic_1_1;\n    let _e76 = roughness_9_1;\n    let _e77 = lightDir_1;\n    let _e78 = lightDir_1;\n    let _e80 = radiance_1_1;\n    let _e81 = shadeSurface(_e72, _e73, _e74, _e75, _e76, _e77, _e78, 1f, _e80);\n    _e8_5 = _e81;\n    let _e83 = _e8_5;\n    return _e83;\n}\n\nfn areaNormalization(alpha_2_: f32, halfAngle: f32) -> f32 {\n    var alpha_2_1: f32;\n    var halfAngle_1: f32;\n    var alphaPrime: f32;\n    var ratio: f32;\n\n    alpha_2_1 = alpha_2_;\n    halfAngle_1 = halfAngle;\n    let _e62 = alpha_2_1;\n    let _e63 = halfAngle_1;\n    alphaPrime = clamp((_e62 + _e63), 0f, 1f);\n    let _e69 = alpha_2_1;\n    let _e70 = alphaPrime;\n    ratio = (_e69 / max(_e70, 0.000001f));\n    let _e75 = ratio;\n    let _e76 = ratio;\n    return (_e75 * _e76);\n}\n\nfn sphereLightSample(toLight_1: vec3<f32>, dist: f32, sourceRadius: f32, reflected: vec3<f32>, alpha_3_: f32) -> AreaLightSample {\n    var toLight_2: vec3<f32>;\n    var dist_1: f32;\n    var sourceRadius_1: f32;\n    var reflected_1: vec3<f32>;\n    var alpha_3_1: f32;\n    var result: AreaLightSample = AreaLightSample(vec3(0f), 0f);\n    var _e15_5: AreaLightSample;\n    var centerToRay: vec3<f32>;\n    var closest: vec3<f32>;\n    var _e34_1: f32;\n    var _e35_: AreaLightSample;\n\n    toLight_2 = toLight_1;\n    dist_1 = dist;\n    sourceRadius_1 = sourceRadius;\n    reflected_1 = reflected;\n    alpha_3_1 = alpha_3_;\n    let _e73 = sourceRadius_1;\n    if (_e73 <= 0f) {\n        {\n            let _e77 = toLight_2;\n            let _e78 = dist_1;\n            result.direction = (_e77 / vec3(max(_e78, 0.000001f)));\n            result.normalization = 1f;\n            let _e85 = result;\n            _e15_5 = _e85;\n            let _e87 = _e15_5;\n            return _e87;\n        }\n    }\n    let _e88 = toLight_2;\n    let _e89 = reflected_1;\n    let _e91 = reflected_1;\n    let _e93 = toLight_2;\n    centerToRay = ((dot(_e88, _e89) * _e91) - _e93);\n    let _e96 = toLight_2;\n    let _e97 = centerToRay;\n    let _e98 = sourceRadius_1;\n    let _e99 = centerToRay;\n    closest = (_e96 + (_e97 * clamp((_e98 / max(length(_e99), 0.000001f)), 0f, 1f)));\n    let _e111 = closest;\n    result.direction = normalize(_e111);\n    let _e113 = alpha_3_1;\n    let _e114 = sourceRadius_1;\n    let _e116 = dist_1;\n    let _e121 = areaNormalization(_e113, (_e114 / max((2f * _e116), 0.000001f)));\n    _e34_1 = _e121;\n    let _e124 = _e34_1;\n    result.normalization = _e124;\n    let _e125 = result;\n    _e35_ = _e125;\n    let _e127 = _e35_;\n    return _e127;\n}\n\nfn discLightSample(lightDir_1_: vec3<f32>, angularRadius: f32, reflected_1_: vec3<f32>, alpha_4_: f32) -> AreaLightSample {\n    var lightDir_1_1: vec3<f32>;\n    var angularRadius_1: f32;\n    var reflected_1_1: vec3<f32>;\n    var alpha_4_1: f32;\n    var result_1_: AreaLightSample = AreaLightSample(vec3(0f), 0f);\n    var _e10_2: AreaLightSample;\n    var cosAngle_1_: f32;\n    var LoR: f32;\n    var perpendicular: vec3<f32>;\n    var len: f32;\n    var _e30_3: f32;\n    var _e31_3: AreaLightSample;\n\n    lightDir_1_1 = lightDir_1_;\n    angularRadius_1 = angularRadius;\n    reflected_1_1 = reflected_1_;\n    alpha_4_1 = alpha_4_;\n    let _e72 = lightDir_1_1;\n    result_1_.direction = _e72;\n    result_1_.normalization = 1f;\n    let _e75 = angularRadius_1;\n    if (_e75 <= 0f) {\n        {\n            let _e78 = result_1_;\n            _e10_2 = _e78;\n            let _e80 = _e10_2;\n            return _e80;\n        }\n    }\n    let _e81 = angularRadius_1;\n    cosAngle_1_ = cos(_e81);\n    let _e84 = lightDir_1_1;\n    let _e85 = reflected_1_1;\n    LoR = dot(_e84, _e85);\n    let _e88 = LoR;\n    let _e89 = cosAngle_1_;\n    if (_e88 >= _e89) {\n        {\n            let _e92 = reflected_1_1;\n            result_1_.direction = _e92;\n        }\n    } else {\n        {\n            let _e93 = reflected_1_1;\n            let _e94 = LoR;\n            let _e95 = lightDir_1_1;\n            perpendicular = (_e93 - (_e94 * _e95));\n            let _e99 = perpendicular;\n            len = length(_e99);\n            let _e102 = len;\n            if (_e102 > 0.000001f) {\n                {\n                    let _e106 = lightDir_1_1;\n                    let _e107 = cosAngle_1_;\n                    let _e109 = perpendicular;\n                    let _e110 = len;\n                    let _e113 = angularRadius_1;\n                    result_1_.direction = ((_e106 * _e107) + ((_e109 / vec3(_e110)) * sin(_e113)));\n                }\n            }\n        }\n    }\n    let _e117 = alpha_4_1;\n    let _e118 = angularRadius_1;\n    let _e121 = areaNormalization(_e117, (_e118 * 0.5f));\n    _e30_3 = _e121;\n    let _e124 = _e30_3;\n    result_1_.normalization = _e124;\n    let _e125 = result_1_;\n    _e31_3 = _e125;\n    let _e127 = _e31_3;\n    return _e127;\n}\n\nfn distanceAttenuation(d2_: f32, invRangeSquared: f32) -> f32 {\n    var d2_1: f32;\n    var invRangeSquared_1: f32;\n    var f_1_: f32;\n    var w: f32;\n\n    d2_1 = d2_;\n    invRangeSquared_1 = invRangeSquared;\n    let _e62 = d2_1;\n    let _e63 = invRangeSquared_1;\n    f_1_ = (_e62 * _e63);\n    let _e67 = f_1_;\n    let _e68 = f_1_;\n    w = clamp((1f - (_e67 * _e68)), 0f, 1f);\n    let _e75 = w;\n    let _e76 = w;\n    let _e78 = d2_1;\n    return ((_e75 * _e76) / max(_e78, 0.0001f));\n}\n\nfn spotAttenuation(cosAngle: f32, coneScale: f32, coneOffset: f32) -> f32 {\n    var cosAngle_1: f32;\n    var coneScale_1: f32;\n    var coneOffset_1: f32;\n    var a_1_: f32;\n\n    cosAngle_1 = cosAngle;\n    coneScale_1 = coneScale;\n    coneOffset_1 = coneOffset;\n    let _e64 = cosAngle_1;\n    let _e65 = coneScale_1;\n    let _e67 = coneOffset_1;\n    a_1_ = clamp(((_e64 * _e65) + _e67), 0f, 1f);\n    let _e73 = a_1_;\n    let _e74 = a_1_;\n    return (_e73 * _e74);\n}\n\nfn evaluateDirectionalLight(light: DirectionalLight, N_4_2: vec3<f32>, V_3_: vec3<f32>, albedo_2_: vec3<f32>, metallic_2_: f32, roughness_10_: f32, visibility: f32) -> vec3<f32> {\n    var light_1: DirectionalLight;\n    var N_4_3: vec3<f32>;\n    var V_3_1: vec3<f32>;\n    var albedo_2_1: vec3<f32>;\n    var metallic_2_1: f32;\n    var roughness_10_1: f32;\n    var visibility_1: f32;\n    var L_2_1: vec3<f32>;\n    var radiance_2_: vec3<f32>;\n    var perceptual_1_: f32;\n    var _e27_3: AreaLightSample;\n    var _e30_4: vec3<f32>;\n\n    light_1 = light;\n    N_4_3 = N_4_2;\n    V_3_1 = V_3_;\n    albedo_2_1 = albedo_2_;\n    metallic_2_1 = metallic_2_;\n    roughness_10_1 = roughness_10_;\n    visibility_1 = visibility;\n    let _e72 = light_1;\n    let _e74 = light_1;\n    if (dot(_e72.direction, _e74.direction) <= 0.000001f) {\n        {\n            return vec3(0f);\n        }\n    }\n    let _e81 = light_1;\n    L_2_1 = normalize(-(_e81.direction));\n    let _e86 = light_1;\n    let _e88 = light_1;\n    let _e90 = visibility_1;\n    radiance_2_ = (_e86.color * (_e88.intensity * _e90));\n    let _e94 = roughness_10_1;\n    perceptual_1_ = max(_e94, MIN_PERCEPTUAL_ROUGHNESS);\n    let _e97 = L_2_1;\n    let _e98 = light_1;\n    let _e100 = V_3_1;\n    let _e102 = N_4_3;\n    let _e104 = perceptual_1_;\n    let _e105 = perceptual_1_;\n    let _e107 = discLightSample(_e97, _e98.angularRadius, reflect(-(_e100), _e102), (_e104 * _e105));\n    _e27_3 = _e107;\n    let _e109 = N_4_3;\n    let _e110 = V_3_1;\n    let _e111 = albedo_2_1;\n    let _e112 = metallic_2_1;\n    let _e113 = roughness_10_1;\n    let _e114 = L_2_1;\n    let _e115 = _e27_3;\n    let _e117 = _e27_3;\n    let _e119 = radiance_2_;\n    let _e120 = shadeSurface(_e109, _e110, _e111, _e112, _e113, _e114, _e115.direction, _e117.normalization, _e119);\n    _e30_4 = _e120;\n    let _e122 = _e30_4;\n    return _e122;\n}\n\nfn evaluatePointLight(light_1_: PointLight, fragPos_1: vec3<f32>, N_5_2: vec3<f32>, V_4_: vec3<f32>, albedo_3_: vec3<f32>, metallic_3_: f32, roughness_11_: f32, visibility_1_: f32) -> vec3<f32> {\n    var light_1_1: PointLight;\n    var fragPos_2: vec3<f32>;\n    var N_5_3: vec3<f32>;\n    var V_4_1: vec3<f32>;\n    var albedo_3_1: vec3<f32>;\n    var metallic_3_1: f32;\n    var roughness_11_1: f32;\n    var visibility_1_1: f32;\n    var toLight_1_1: vec3<f32>;\n    var d2_1_: f32;\n    var _e16_6: f32;\n    var dist_1_: f32;\n    var L_3_: vec3<f32>;\n    var radiance_3_: vec3<f32>;\n    var perceptual_2_: f32;\n    var _e37_4: AreaLightSample;\n    var _e40_2: vec3<f32>;\n\n    light_1_1 = light_1_;\n    fragPos_2 = fragPos_1;\n    N_5_3 = N_5_2;\n    V_4_1 = V_4_;\n    albedo_3_1 = albedo_3_;\n    metallic_3_1 = metallic_3_;\n    roughness_11_1 = roughness_11_;\n    visibility_1_1 = visibility_1_;\n    let _e74 = light_1_1;\n    let _e76 = fragPos_2;\n    toLight_1_1 = (_e74.position - _e76);\n    let _e79 = toLight_1_1;\n    let _e80 = toLight_1_1;\n    let _e82 = light_1_1;\n    let _e84 = light_1_1;\n    d2_1_ = max(dot(_e79, _e80), (_e82.sourceRadius * _e84.sourceRadius));\n    let _e89 = d2_1_;\n    let _e90 = light_1_1;\n    let _e92 = distanceAttenuation(_e89, _e90.invRangeSquared);\n    _e16_6 = _e92;\n    let _e94 = _e16_6;\n    if (_e94 <= 0f) {\n        {\n            return vec3(0f);\n        }\n    }\n    let _e99 = d2_1_;\n    dist_1_ = sqrt(_e99);\n    let _e102 = toLight_1_1;\n    let _e103 = dist_1_;\n    L_3_ = (_e102 / vec3(max(_e103, 0.000001f)));\n    let _e109 = light_1_1;\n    let _e111 = light_1_1;\n    let _e113 = _e16_6;\n    let _e115 = visibility_1_1;\n    radiance_3_ = (_e109.color * ((_e111.intensity * _e113) * _e115));\n    let _e119 = roughness_11_1;\n    perceptual_2_ = max(_e119, MIN_PERCEPTUAL_ROUGHNESS);\n    let _e122 = toLight_1_1;\n    let _e123 = dist_1_;\n    let _e124 = light_1_1;\n    let _e126 = V_4_1;\n    let _e128 = N_5_3;\n    let _e130 = perceptual_2_;\n    let _e131 = perceptual_2_;\n    let _e133 = sphereLightSample(_e122, _e123, _e124.sourceRadius, reflect(-(_e126), _e128), (_e130 * _e131));\n    _e37_4 = _e133;\n    let _e135 = N_5_3;\n    let _e136 = V_4_1;\n    let _e137 = albedo_3_1;\n    let _e138 = metallic_3_1;\n    let _e139 = roughness_11_1;\n    let _e140 = L_3_;\n    let _e141 = _e37_4;\n    let _e143 = _e37_4;\n    let _e145 = radiance_3_;\n    let _e146 = shadeSurface(_e135, _e136, _e137, _e138, _e139, _e140, _e141.direction, _e143.normalization, _e145);\n    _e40_2 = _e146;\n    let _e148 = _e40_2;\n    return _e148;\n}\n\nfn evaluateSpotLight(light_2_: SpotLight, fragPos_1_: vec3<f32>, N_6_: vec3<f32>, V_5_: vec3<f32>, albedo_4_: vec3<f32>, metallic_4_: f32, roughness_12_: f32, visibility_2_: f32) -> vec3<f32> {\n    var light_2_1: SpotLight;\n    var fragPos_1_1: vec3<f32>;\n    var N_6_1: vec3<f32>;\n    var V_5_1: vec3<f32>;\n    var albedo_4_1: vec3<f32>;\n    var metallic_4_1: f32;\n    var roughness_12_1: f32;\n    var visibility_2_1: f32;\n    var toLight_2_: vec3<f32>;\n    var d2_2_: f32;\n    var _e16_7: f32;\n    var dist_2_: f32;\n    var L_4_: vec3<f32>;\n    var _e32_3: f32;\n    var radiance_4_: vec3<f32>;\n    var perceptual_3_: f32;\n    var _e45_3: AreaLightSample;\n    var _e48_1: vec3<f32>;\n\n    light_2_1 = light_2_;\n    fragPos_1_1 = fragPos_1_;\n    N_6_1 = N_6_;\n    V_5_1 = V_5_;\n    albedo_4_1 = albedo_4_;\n    metallic_4_1 = metallic_4_;\n    roughness_12_1 = roughness_12_;\n    visibility_2_1 = visibility_2_;\n    let _e74 = light_2_1;\n    let _e76 = fragPos_1_1;\n    toLight_2_ = (_e74.position - _e76);\n    let _e79 = toLight_2_;\n    let _e80 = toLight_2_;\n    let _e82 = light_2_1;\n    let _e84 = light_2_1;\n    d2_2_ = max(dot(_e79, _e80), (_e82.sourceRadius * _e84.sourceRadius));\n    let _e89 = d2_2_;\n    let _e90 = light_2_1;\n    let _e92 = distanceAttenuation(_e89, _e90.invRangeSquared);\n    _e16_7 = _e92;\n    let _e94 = _e16_7;\n    if (_e94 <= 0f) {\n        {\n            return vec3(0f);\n        }\n    }\n    let _e99 = d2_2_;\n    dist_2_ = sqrt(_e99);\n    let _e102 = toLight_2_;\n    let _e103 = dist_2_;\n    L_4_ = (_e102 / vec3(max(_e103, 0.000001f)));\n    let _e109 = L_4_;\n    let _e110 = light_2_1;\n    let _e115 = light_2_1;\n    let _e117 = light_2_1;\n    let _e119 = spotAttenuation(dot(_e109, normalize(-(_e110.direction))), _e115.coneScale, _e117.coneOffset);\n    _e32_3 = _e119;\n    let _e121 = light_2_1;\n    let _e123 = light_2_1;\n    let _e125 = _e16_7;\n    let _e127 = _e32_3;\n    let _e129 = visibility_2_1;\n    radiance_4_ = (_e121.color * (((_e123.intensity * _e125) * _e127) * _e129));\n    let _e133 = roughness_12_1;\n    perceptual_3_ = max(_e133, MIN_PERCEPTUAL_ROUGHNESS);\n    let _e136 = toLight_2_;\n    let _e137 = dist_2_;\n    let _e138 = light_2_1;\n    let _e140 = V_5_1;\n    let _e142 = N_6_1;\n    let _e144 = perceptual_3_;\n    let _e145 = perceptual_3_;\n    let _e147 = sphereLightSample(_e136, _e137, _e138.sourceRadius, reflect(-(_e140), _e142), (_e144 * _e145));\n    _e45_3 = _e147;\n    let _e149 = N_6_1;\n    let _e150 = V_5_1;\n    let _e151 = albedo_4_1;\n    let _e152 = metallic_4_1;\n    let _e153 = roughness_12_1;\n    let _e154 = L_4_;\n    let _e155 = _e45_3;\n    let _e157 = _e45_3;\n    let _e159 = radiance_4_;\n    let _e160 = shadeSurface(_e149, _e150, _e151, _e152, _e153, _e154, _e155.direction, _e157.normalization, _e159);\n    _e48_1 = _e160;\n    let _e162 = _e48_1;\n    return _e162;\n}\n\nfn thinTransmission(N_7_: vec3<f32>, V_6_: vec3<f32>, L_1_1: vec3<f32>, albedo_5_: vec3<f32>, t_1: f32) -> vec3<f32> {\n    var N_7_1: vec3<f32>;\n    var V_6_1: vec3<f32>;\n    var L_1_2: vec3<f32>;\n    var albedo_5_1: vec3<f32>;\n    var t_2: f32;\n    var back: f32;\n    var lobe: f32;\n    var glow: f32;\n\n    N_7_1 = N_7_;\n    V_6_1 = V_6_;\n    L_1_2 = L_1_1;\n    albedo_5_1 = albedo_5_;\n    t_2 = t_1;\n    let _e68 = N_7_1;\n    let _e69 = L_1_2;\n    back = clamp(-(dot(_e68, _e69)), 0f, 1f);\n    let _e76 = V_6_1;\n    let _e78 = L_1_2;\n    lobe = pow(clamp(dot(-(_e76), _e78), 0f, 1f), TRANSMISSION_SHARPNESS);\n    let _e85 = back;\n    let _e87 = lobe;\n    let _e91 = back;\n    glow = ((TRANSMISSION_DIFFUSE * _e85) + ((TRANSMISSION_FORWARD * _e87) * (0.35f + (0.65f * _e91))));\n    let _e97 = albedo_5_1;\n    let _e98 = t_2;\n    let _e99 = glow;\n    return (_e97 * ((_e98 * _e99) / PI));\n}\n\nfn evaluateDirectionalTransmission(light_3_: DirectionalLight, N_8_: vec3<f32>, V_7_: vec3<f32>, albedo_6_: vec3<f32>, t_1_1: f32, visibility_3_: f32) -> vec3<f32> {\n    var light_3_1: DirectionalLight;\n    var N_8_1: vec3<f32>;\n    var V_7_1: vec3<f32>;\n    var albedo_6_1: vec3<f32>;\n    var t_1_2: f32;\n    var visibility_3_1: f32;\n    var L_5_: vec3<f32>;\n    var _e16_8: vec3<f32>;\n\n    light_3_1 = light_3_;\n    N_8_1 = N_8_;\n    V_7_1 = V_7_;\n    albedo_6_1 = albedo_6_;\n    t_1_2 = t_1_1;\n    visibility_3_1 = visibility_3_;\n    let _e70 = light_3_1;\n    let _e72 = light_3_1;\n    if (dot(_e70.direction, _e72.direction) <= 0.000001f) {\n        {\n            return vec3(0f);\n        }\n    }\n    let _e79 = light_3_1;\n    L_5_ = normalize(-(_e79.direction));\n    let _e84 = N_8_1;\n    let _e85 = V_7_1;\n    let _e86 = L_5_;\n    let _e87 = albedo_6_1;\n    let _e88 = t_1_2;\n    let _e89 = thinTransmission(_e84, _e85, _e86, _e87, _e88);\n    _e16_8 = _e89;\n    let _e91 = _e16_8;\n    let _e92 = light_3_1;\n    let _e95 = light_3_1;\n    let _e97 = visibility_3_1;\n    return ((_e91 * _e92.color) * (_e95.intensity * _e97));\n}\n\nfn evaluateSpotTransmission(light_4_: SpotLight, fragPos_2_: vec3<f32>, N_9_: vec3<f32>, V_8_: vec3<f32>, albedo_7_: vec3<f32>, t_2_1: f32, visibility_4_: f32) -> vec3<f32> {\n    var light_4_1: SpotLight;\n    var fragPos_2_1: vec3<f32>;\n    var N_9_1: vec3<f32>;\n    var V_8_1: vec3<f32>;\n    var albedo_7_1: vec3<f32>;\n    var t_2_2: f32;\n    var visibility_4_1: f32;\n    var toLight_3_: vec3<f32>;\n    var d2_3_: f32;\n    var _e15_6: f32;\n    var L_6_: vec3<f32>;\n    var _e31_4: f32;\n    var _e32_4: vec3<f32>;\n\n    light_4_1 = light_4_;\n    fragPos_2_1 = fragPos_2_;\n    N_9_1 = N_9_;\n    V_8_1 = V_8_;\n    albedo_7_1 = albedo_7_;\n    t_2_2 = t_2_1;\n    visibility_4_1 = visibility_4_;\n    let _e72 = light_4_1;\n    let _e74 = fragPos_2_1;\n    toLight_3_ = (_e72.position - _e74);\n    let _e77 = toLight_3_;\n    let _e78 = toLight_3_;\n    let _e80 = light_4_1;\n    let _e82 = light_4_1;\n    d2_3_ = max(dot(_e77, _e78), (_e80.sourceRadius * _e82.sourceRadius));\n    let _e87 = d2_3_;\n    let _e88 = light_4_1;\n    let _e90 = distanceAttenuation(_e87, _e88.invRangeSquared);\n    _e15_6 = _e90;\n    let _e92 = _e15_6;\n    if (_e92 <= 0f) {\n        {\n            return vec3(0f);\n        }\n    }\n    let _e97 = toLight_3_;\n    let _e98 = d2_3_;\n    L_6_ = (_e97 / vec3(max(sqrt(_e98), 0.000001f)));\n    let _e105 = L_6_;\n    let _e106 = light_4_1;\n    let _e111 = light_4_1;\n    let _e113 = light_4_1;\n    let _e115 = spotAttenuation(dot(_e105, normalize(-(_e106.direction))), _e111.coneScale, _e113.coneOffset);\n    _e31_4 = _e115;\n    let _e117 = N_9_1;\n    let _e118 = V_8_1;\n    let _e119 = L_6_;\n    let _e120 = albedo_7_1;\n    let _e121 = t_2_2;\n    let _e122 = thinTransmission(_e117, _e118, _e119, _e120, _e121);\n    _e32_4 = _e122;\n    let _e124 = _e32_4;\n    let _e125 = light_4_1;\n    let _e128 = light_4_1;\n    let _e130 = _e15_6;\n    let _e132 = _e31_4;\n    let _e134 = visibility_4_1;\n    return ((_e124 * _e125.color) * (((_e128.intensity * _e130) * _e132) * _e134));\n}\n\nfn cleoLightTexel(i_2: i32) -> vec4<f32> {\n    var i_3: i32;\n    var _e3_6: i32;\n    var x_1_2: i32;\n    var _e7_10: i32;\n    var y_1_1: i32;\n    var _e13_3: vec4<f32>;\n\n    i_3 = i_2;\n    let _e60 = global_2.u_cluster;\n    _e3_6 = _e60.u_lightDataMask;\n    let _e63 = i_3;\n    let _e64 = _e3_6;\n    x_1_2 = (_e63 & _e64);\n    let _e67 = global_2.u_cluster;\n    _e7_10 = _e67.u_lightDataShift;\n    let _e70 = i_3;\n    let _e71 = _e7_10;\n    y_1_1 = (_e70 >> u32(_e71));\n    let _e75 = x_1_2;\n    let _e76 = y_1_1;\n    let _e79 = textureLoad(u_lightData_t, vec2<i32>(_e75, _e76), 0i);\n    _e13_3 = _e79;\n    let _e81 = _e13_3;\n    return _e81;\n}\n\nfn cleoClusterOf(fragXY: vec2<f32>, viewDepth_2: f32) -> i32 {\n    var fragXY_1: vec2<f32>;\n    var viewDepth_3: f32;\n    var _e4_3: vec2<f32>;\n    var _e8_6: vec2<f32>;\n    var tile: vec2<i32>;\n    var _e16_9: i32;\n    var x_2_1: i32;\n    var _e25_2: i32;\n    var y_2_1: i32;\n    var _e35_1: f32;\n    var _e39_2: f32;\n    var raw: i32;\n    var _e46_1: i32;\n    var z_1_: i32;\n    var _e54_1: i32;\n    var _e58_1: i32;\n\n    fragXY_1 = fragXY;\n    viewDepth_3 = viewDepth_2;\n    let _e62 = global_2.u_cluster;\n    _e4_3 = _e62.u_clusterTileScale;\n    let _e65 = global_2.u_cluster;\n    _e8_6 = _e65.u_clusterTileBias;\n    let _e68 = fragXY_1;\n    let _e69 = _e4_3;\n    let _e71 = _e8_6;\n    tile = vec2<i32>(floor(((_e68 * _e69) + _e71)));\n    let _e76 = global_2.u_cluster;\n    _e16_9 = _e76.u_clusterDim.x;\n    let _e80 = tile;\n    let _e84 = _e16_9;\n    x_2_1 = min(max(_e80.x, 0i), (_e84 - 1i));\n    let _e89 = global_2.u_cluster;\n    _e25_2 = _e89.u_clusterDim.y;\n    let _e93 = tile;\n    let _e97 = _e25_2;\n    y_2_1 = min(max(_e93.y, 0i), (_e97 - 1i));\n    let _e102 = global_2.u_cluster;\n    _e35_1 = _e102.u_clusterZScale;\n    let _e105 = global_2.u_cluster;\n    _e39_2 = _e105.u_clusterZBias;\n    let _e108 = viewDepth_3;\n    let _e112 = _e35_1;\n    let _e114 = _e39_2;\n    raw = i32(floor(((log(max(_e108, 0.0001f)) * _e112) + _e114)));\n    let _e119 = global_2.u_cluster;\n    _e46_1 = _e119.u_clusterDim.z;\n    let _e123 = raw;\n    let _e126 = _e46_1;\n    z_1_ = min(max(_e123, 0i), (_e126 - 1i));\n    let _e131 = global_2.u_cluster;\n    _e54_1 = _e131.u_clusterDim.x;\n    let _e135 = global_2.u_cluster;\n    _e58_1 = _e135.u_clusterDim.y;\n    let _e139 = x_2_1;\n    let _e140 = _e54_1;\n    let _e141 = y_2_1;\n    let _e142 = _e58_1;\n    let _e143 = z_1_;\n    return (_e139 + (_e140 * (_e141 + (_e142 * _e143))));\n}\n\nfn cleoClusterOffset(cluster: i32) -> i32 {\n    var cluster_1: i32;\n    var _e3_7: i32;\n    var _e5_10: vec4<f32>;\n\n    cluster_1 = cluster;\n    let _e60 = global_2.u_cluster;\n    _e3_7 = _e60.u_clusterTableTexel;\n    let _e63 = _e3_7;\n    let _e64 = cluster_1;\n    let _e66 = cleoLightTexel((_e63 + _e64));\n    _e5_10 = _e66;\n    let _e68 = _e5_10;\n    return i32(_e68.x);\n}\n\nfn cleoClusterCount(cluster_1_: i32) -> i32 {\n    var cluster_1_1: i32;\n    var _e3_8: i32;\n    var _e5_11: vec4<f32>;\n\n    cluster_1_1 = cluster_1_;\n    let _e60 = global_2.u_cluster;\n    _e3_8 = _e60.u_clusterTableTexel;\n    let _e63 = _e3_8;\n    let _e64 = cluster_1_1;\n    let _e66 = cleoLightTexel((_e63 + _e64));\n    _e5_11 = _e66;\n    let _e68 = _e5_11;\n    return i32(_e68.y);\n}\n\nfn cleoClusterLight(entry: i32) -> i32 {\n    var entry_1: i32;\n    var value: f32 = 0f;\n    var _e3_9: i32;\n    var _e7_11: vec4<f32>;\n    var lane: i32;\n    var _e21_3: f32;\n\n    entry_1 = entry;\n    let _e62 = global_2.u_cluster;\n    _e3_9 = _e62.u_lightIndexTexel;\n    let _e65 = _e3_9;\n    let _e66 = entry_1;\n    let _e70 = cleoLightTexel((_e65 + (_e66 >> 2u)));\n    _e7_11 = _e70;\n    let _e72 = entry_1;\n    lane = (_e72 & 3i);\n    let _e76 = _e7_11;\n    value = _e76.x;\n    let _e78 = lane;\n    if (_e78 == 1i) {\n        {\n            let _e81 = _e7_11;\n            value = _e81.y;\n        }\n    } else {\n        {\n            let _e83 = lane;\n            if (_e83 == 2i) {\n                {\n                    let _e86 = _e7_11;\n                    value = _e86.z;\n                }\n            } else {\n                {\n                    let _e88 = lane;\n                    if (_e88 == 3i) {\n                        {\n                            let _e91 = _e7_11;\n                            value = _e91.w;\n                        }\n                    }\n                }\n            }\n        }\n    }\n    let _e93 = value;\n    _e21_3 = _e93;\n    let _e95 = _e21_3;\n    return i32(_e95);\n}\n\nfn cleoLight(index: i32) -> ClusteredLight {\n    var index_1: i32;\n    var out: ClusteredLight = ClusteredLight(SpotLight(vec3(0f), 0f, vec3(0f), 0f, vec3(0f), 0f, 0f, 0f), 0i, 0i);\n    var _e3_10: i32;\n    var base: i32;\n    var _e7_12: vec4<f32>;\n    var _e10_3: vec4<f32>;\n    var _e13_4: vec4<f32>;\n    var _e16_10: vec4<f32>;\n    var _e48_2: ClusteredLight;\n\n    index_1 = index;\n    let _e76 = global_2.u_cluster;\n    _e3_10 = _e76.u_lightRecordTexel;\n    let _e79 = _e3_10;\n    let _e80 = index_1;\n    base = (_e79 + (_e80 * 4i));\n    let _e85 = base;\n    let _e86 = cleoLightTexel(_e85);\n    _e7_12 = _e86;\n    let _e88 = base;\n    let _e91 = cleoLightTexel((_e88 + 1i));\n    _e10_3 = _e91;\n    let _e93 = base;\n    let _e96 = cleoLightTexel((_e93 + 2i));\n    _e13_4 = _e96;\n    let _e98 = base;\n    let _e101 = cleoLightTexel((_e98 + 3i));\n    _e16_10 = _e101;\n    let _e105 = _e7_12;\n    out.light.position = _e105.xyz;\n    let _e109 = _e7_12;\n    out.light.invRangeSquared = _e109.w;\n    let _e113 = _e10_3;\n    out.light.color = _e113.xyz;\n    let _e117 = _e10_3;\n    out.light.intensity = _e117.w;\n    let _e121 = _e13_4;\n    out.light.direction = _e121.xyz;\n    let _e125 = _e13_4;\n    out.light.sourceRadius = _e125.w;\n    let _e129 = _e16_10;\n    out.light.coneScale = _e129.x;\n    let _e133 = _e16_10;\n    out.light.coneOffset = _e133.y;\n    let _e136 = _e16_10;\n    out.spotShadowLayer = i32(_e136.z);\n    let _e140 = _e16_10;\n    out.pointShadowSlot = i32(_e140.w);\n    let _e143 = out;\n    _e48_2 = _e143;\n    let _e145 = _e48_2;\n    return _e145;\n}\n\nfn cleoLightReaches(light_5_: SpotLight, p_2: vec3<f32>) -> bool {\n    var light_5_1: SpotLight;\n    var p_3: vec3<f32>;\n    var toLight_4_: vec3<f32>;\n    var d2_4_: f32;\n    var cosAngle_2_: f32;\n\n    light_5_1 = light_5_;\n    p_3 = p_2;\n    let _e62 = light_5_1;\n    let _e64 = p_3;\n    toLight_4_ = (_e62.position - _e64);\n    let _e67 = toLight_4_;\n    let _e68 = toLight_4_;\n    d2_4_ = dot(_e67, _e68);\n    let _e71 = d2_4_;\n    let _e72 = light_5_1;\n    if ((_e71 * _e72.invRangeSquared) >= 1f) {\n        {\n            return false;\n        }\n    }\n    let _e78 = d2_4_;\n    let _e79 = light_5_1;\n    let _e81 = light_5_1;\n    if (_e78 <= (_e79.sourceRadius * _e81.sourceRadius)) {\n        {\n            return true;\n        }\n    }\n    let _e86 = light_5_1;\n    if (_e86.coneScale == 0f) {\n        {\n            let _e90 = light_5_1;\n            return (_e90.coneOffset > 0f);\n        }\n    }\n    let _e94 = toLight_4_;\n    let _e95 = light_5_1;\n    let _e100 = d2_4_;\n    cosAngle_2_ = (dot(_e94, normalize(-(_e95.direction))) * inverseSqrt(max(_e100, 0.000000000001f)));\n    let _e106 = cosAngle_2_;\n    let _e107 = light_5_1;\n    let _e110 = light_5_1;\n    return (((_e106 * _e107.coneScale) + _e110.coneOffset) > 0f);\n}\n\nfn evaluatePointLight_1(l: PointLight, p_4: vec3<f32>, N_4: vec3<f32>, V_2: vec3<f32>, albedo_2: vec3<f32>, metallic_2: f32, roughness_2: f32) -> vec3<f32> {\n    var l_1: PointLight;\n    var p_5: vec3<f32>;\n    var N_5: vec3<f32>;\n    var V_3: vec3<f32>;\n    var albedo_3: vec3<f32>;\n    var metallic_3: f32;\n    var roughness_3: f32;\n\n    l_1 = l;\n    p_5 = p_4;\n    N_5 = N_4;\n    V_3 = V_2;\n    albedo_3 = albedo_2;\n    metallic_3 = metallic_2;\n    roughness_3 = roughness_2;\n    let _e72 = l_1;\n    let _e73 = p_5;\n    let _e74 = N_5;\n    let _e75 = V_3;\n    let _e76 = albedo_3;\n    let _e77 = metallic_3;\n    let _e78 = roughness_3;\n    let _e80 = evaluatePointLight(_e72, _e73, _e74, _e75, _e76, _e77, _e78, 1f);\n    return _e80;\n}\n\nfn accumulateLight_1(N_6: vec3<f32>, V_4: vec3<f32>, albedo_4: vec3<f32>, metallic_4: f32, roughness_4: f32, lightDir_2: vec3<f32>, radiance_2: vec3<f32>, Lo: ptr<function, vec3<f32>>) {\n    var N_7: vec3<f32>;\n    var V_5: vec3<f32>;\n    var albedo_5: vec3<f32>;\n    var metallic_5: f32;\n    var roughness_5: f32;\n    var lightDir_3: vec3<f32>;\n    var radiance_3: vec3<f32>;\n\n    N_7 = N_6;\n    V_5 = V_4;\n    albedo_5 = albedo_4;\n    metallic_5 = metallic_4;\n    roughness_5 = roughness_4;\n    lightDir_3 = lightDir_2;\n    radiance_3 = radiance_2;\n    let _e73 = (*Lo);\n    let _e74 = N_7;\n    let _e75 = V_5;\n    let _e76 = albedo_5;\n    let _e77 = metallic_5;\n    let _e78 = roughness_5;\n    let _e79 = lightDir_3;\n    let _e80 = radiance_3;\n    let _e81 = accumulateLight(_e74, _e75, _e76, _e77, _e78, _e79, _e80);\n    (*Lo) = (_e73 + _e81);\n    return;\n}\n\nfn cleoScreenUV() -> vec2<f32> {\n    let _e58 = cleoFragCoord;\n    let _e59 = global.u_resolution;\n    return (_e58 / max(_e59, vec2(1f)));\n}\n\nfn cleoHasScene() -> bool {\n    let _e58 = global.u_depthParams;\n    return (_e58.w > 0.5f);\n}\n\nfn cleoSceneViewDepth(uv_2: vec2<f32>) -> f32 {\n    var uv_3: vec2<f32>;\n    var d_2: f32;\n    var n_2: f32;\n    var f_2: f32;\n    var z_1: f32;\n\n    uv_3 = uv_2;\n    let _e60 = uv_3;\n    let _e61 = textureSample(u_sceneDepth_t, u_sceneDepth_s, _e60);\n    d_2 = _e61.x;\n    let _e64 = global.u_depthParams;\n    n_2 = _e64.x;\n    let _e67 = global.u_depthParams;\n    f_2 = _e67.y;\n    let _e70 = global.u_depthParams;\n    if (_e70.z > 0.5f) {\n        let _e74 = n_2;\n        let _e75 = d_2;\n        let _e76 = f_2;\n        let _e77 = n_2;\n        return (_e74 + (_e75 * (_e76 - _e77)));\n    }\n    let _e81 = d_2;\n    z_1 = ((_e81 * 2f) - 1f);\n    let _e88 = n_2;\n    let _e90 = f_2;\n    let _e92 = f_2;\n    let _e93 = n_2;\n    let _e95 = z_1;\n    let _e96 = f_2;\n    let _e97 = n_2;\n    return (((2f * _e88) * _e90) / ((_e92 + _e93) - (_e95 * (_e96 - _e97))));\n}\n\nfn cleoFragViewDepth() -> f32 {\n    let _e58 = cleoViewDepth();\n    return _e58;\n}\n\nfn cleoSceneColor(uv_4: vec2<f32>) -> vec3<f32> {\n    var uv_5: vec2<f32>;\n\n    uv_5 = uv_4;\n    let _e60 = uv_5;\n    let _e61 = textureSample(u_sceneColor_t, u_sceneColor_s, _e60);\n    return _e61.xyz;\n}\n\nfn _cleoInterface() -> f32 {\n    let _e67 = global.u_viewPos;\n    let _e69 = global_3.u_actors;\n    let _e76 = textureSample(u_envMap_t, u_envMap_s, vec3<f32>(0f, 0f, 1f));\n    let _e81 = textureSample(u_sceneDepth_t, u_sceneDepth_s, vec2(0f));\n    let _e86 = textureSample(u_sceneColor_t, u_sceneColor_s, vec2(0f));\n    let _e91 = textureSample(u_flowMap_t, u_flowMap_s, vec2(0f));\n    let _e96 = fragPos_3;\n    let _e97 = getNormal();\n    let _e98 = fragPos_3;\n    let _e99 = cleoPunctualVisibility(0i, 0i, _e96, _e97, _e98);\n    let _e102 = cleoLightTexel(0i);\n    return (0f * (((((((_e67.x + _e69.x) + _e76.x) + _e81.x) + _e86.x) + _e91.x) + _e99) + _e102.x));\n}\n\nfn vapor(p_6: vec2<f32>, t_3: f32) -> f32 {\n    var p_7: vec2<f32>;\n    var t_4: f32;\n    var sum_1: f32 = 0f;\n    var amp_1: f32 = 0.52f;\n    var k_1: i32 = 0i;\n\n    p_7 = p_6;\n    t_4 = t_3;\n    loop {\n        let _e76 = k_1;\n        if !((_e76 < 5i)) {\n            break;\n        }\n        {\n            let _e83 = p_7;\n            let _e85 = p_7;\n            let _e87 = t_4;\n            let _e90 = p_7;\n            let _e92 = t_4;\n            p_7 = (_e83 + (0.62f * vec2<f32>(sin((_e85.y + _e87)), cos((_e90.x - (_e92 * 0.79f))))));\n            let _e100 = sum_1;\n            let _e101 = amp_1;\n            let _e102 = p_7;\n            let _e104 = t_4;\n            let _e110 = p_7;\n            let _e112 = t_4;\n            sum_1 = (_e100 + ((_e101 * sin((_e102.x + (_e104 * 0.41f)))) * cos((_e110.y - (_e112 * 0.29f)))));\n            let _e127 = p_7;\n            p_7 = ((mat2x2<f32>(vec2<f32>(1.57f, 1.22f), vec2<f32>(-1.22f, 1.57f)) * _e127) + vec2<f32>(3.1f, 0.7f));\n            let _e133 = amp_1;\n            amp_1 = (_e133 * 0.57f);\n        }\n        continuing {\n            let _e80 = k_1;\n            k_1 = (_e80 + 1i);\n        }\n    }\n    let _e136 = sum_1;\n    return _e136;\n}\n\nfn fragment() -> vec4<f32> {\n    var p_8: vec2<f32>;\n    var size: vec2<f32> = vec2<f32>(18f, 10f);\n    var uv_6: vec2<f32>;\n    var f_3: vec4<f32>;\n    var v: vec2<f32>;\n    var t_5: f32;\n    var q: vec2<f32>;\n    var a_2: f32;\n    var b: f32;\n    var warp: vec2<f32>;\n    var c_5: f32;\n    var plume: vec2<f32>;\n    var mist: vec2<f32>;\n    var dye: vec2<f32>;\n    var density: f32;\n    var contact: f32;\n    var cyan: vec3<f32> = vec3<f32>(0.002f, 0.63f, 1f);\n    var rose: vec3<f32> = vec3<f32>(1f, 0.002f, 0.42f);\n    var boundary: f32;\n    var side: f32;\n    var ink: vec3<f32>;\n    var fringe: f32;\n    var cloud: f32;\n    var edge: f32;\n    var smoke: f32;\n    var col: vec3<f32>;\n    var pigment: vec3<f32>;\n    var line: f32;\n    var local_6: f32;\n    var pad: vec2<f32>;\n    var local_7: vec3<f32>;\n    var local_8: vec3<f32>;\n    var local_9: vec3<f32>;\n    var glow_1: vec3<f32>;\n\n    let _e66 = fragPos_3;\n    let _e68 = global_3.u_origin;\n    p_8 = (_e66.xz - _e68);\n    let _e75 = p_8;\n    let _e76 = size;\n    uv_6 = ((_e75 / _e76) + vec2(0.5f));\n    let _e82 = uv_6;\n    let _e83 = textureSample(u_flowMap_t, u_flowMap_s, _e82);\n    f_3 = _e83;\n    let _e85 = f_3;\n    let _e90 = global_3.u_actors;\n    v = ((_e85.xy - vec2(0.502f)) * _e90.w);\n    let _e94 = global.u_time;\n    t_5 = (_e94 * 0.52f);\n    let _e98 = p_8;\n    let _e101 = v;\n    q = ((_e98 * 0.94f) - (_e101 * 1.8f));\n    let _e106 = q;\n    let _e107 = t_5;\n    let _e108 = vapor(_e106, _e107);\n    a_2 = _e108;\n    let _e110 = q;\n    let _e118 = a_2;\n    let _e125 = t_5;\n    let _e127 = vapor((((_e110 * 0.76f) + vec2<f32>(3.7f, -1.4f)) + vec2((_e118 * 1.53f))), (-0.76f * _e125));\n    b = _e127;\n    let _e129 = a_2;\n    let _e130 = b;\n    warp = vec2<f32>(_e129, _e130);\n    let _e133 = q;\n    let _e136 = warp;\n    let _e140 = t_5;\n    let _e143 = vapor(((_e133 * 1.68f) + (_e136 * 2.6f)), (_e140 * 0.85f));\n    c_5 = _e143;\n    let _e145 = uv_6;\n    let _e146 = warp;\n    let _e150 = c_5;\n    let _e154 = size;\n    let _e157 = textureSample(u_flowMap_t, u_flowMap_s, (_e145 + (((_e146 * 0.62f) + vec2((0.18f * _e150))) / _e154)));\n    plume = _e157.zw;\n    let _e160 = uv_6;\n    let _e161 = warp;\n    let _e164 = v;\n    let _e166 = size;\n    let _e169 = textureSample(u_flowMap_t, u_flowMap_s, (_e160 - (((_e161 * 0.85f) + _e164) / _e166)));\n    mist = _e169.zw;\n    let _e172 = plume;\n    let _e175 = mist;\n    let _e179 = f_3;\n    let _e184 = global_3.u_actors;\n    dye = ((((_e172 * 0.57f) + (_e175 * 0.19f)) + (_e179.zw * 0.24f)) * _e184.w);\n    let _e188 = dye;\n    let _e190 = dye;\n    density = (_e188.x + _e190.y);\n    let _e196 = dye;\n    let _e198 = dye;\n    contact = (2f * sqrt(max(0f, (_e196.x * _e198.y))));\n    let _e215 = p_8;\n    let _e218 = a_2;\n    let _e222 = b;\n    let _e225 = v;\n    boundary = (((_e215.x + (1.84f * _e218)) + (1.1f * _e222)) - (_e225.x * 5f));\n    let _e234 = boundary;\n    side = smoothstep(-2.35f, 2.35f, _e234);\n    let _e237 = cyan;\n    let _e238 = rose;\n    let _e239 = side;\n    ink = mix(_e237, _e238, vec3(_e239));\n    let _e246 = b;\n    let _e248 = c_5;\n    fringe = (1f - smoothstep(0f, 0.14f, abs((_e246 + (0.33f * _e248)))));\n    let _e258 = b;\n    let _e261 = c_5;\n    let _e265 = a_2;\n    cloud = (0.5f + (0.5f * sin((((4f * _e258) + (2.5f * _e261)) + (1.4f * _e265)))));\n    let _e274 = p_8;\n    edge = smoothstep(0f, 9.5f, abs(_e274.x));\n    let _e281 = cloud;\n    let _e283 = cloud;\n    let _e287 = fringe;\n    let _e291 = c_5;\n    smoke = (((0.028f + ((0.28f * _e281) * _e283)) + (0.13f * _e287)) + (0.12f * abs(_e291)));\n    let _e300 = ink;\n    let _e301 = smoke;\n    let _e305 = edge;\n    col = (vec3<f32>(0.003f, 0.005f, 0.024f) + ((_e300 * _e301) * (0.14f + (0.72f * _e305))));\n    let _e311 = cyan;\n    let _e312 = dye;\n    let _e317 = dye;\n    let _e322 = rose;\n    let _e323 = dye;\n    let _e328 = dye;\n    pigment = (((_e311 * _e312.x) * (1f - (0.64f * _e317.y))) + ((_e322 * _e323.y) * (1f - (0.64f * _e328.x))));\n    let _e335 = col;\n    let _e336 = pigment;\n    let _e339 = cloud;\n    let _e343 = fringe;\n    col = (_e335 + (_e336 * ((0.29f + (0.86f * _e339)) + (0.52f * _e343))));\n    let _e348 = col;\n    let _e353 = contact;\n    let _e356 = cloud;\n    col = (_e348 + ((vec3<f32>(0.28f, 0.045f, 0.68f) * _e353) * (0.24f + (_e356 * 0.66f))));\n    let _e362 = col;\n    let _e368 = density;\n    let _e371 = fringe;\n    col = (_e362 + ((vec3<f32>(0.11f, 0.06f, 0.26f) * min(1f, _e368)) * _e371));\n    let _e374 = col;\n    let _e379 = p_8;\n    let _e380 = global_3.u_orbit;\n    col = (_e374 * (0.31f + (0.69f * smoothstep(0.24f, 0.88f, length((_e379 - _e380))))));\n    let _e387 = p_8;\n    line = abs((length(_e387) - 1.52f));\n    let _e393 = col;\n    let _e401 = line;\n    col = (_e393 + (vec3<f32>(0.12f, 0.18f, 0.34f) * (1f - smoothstep(0.01f, 0.04f, _e401))));\n    let _e406 = col;\n    let _e414 = p_8;\n    let _e421 = p_8;\n    let _e429 = p_8;\n    col = (_e406 + (((vec3<f32>(0.22f, 0.28f, 0.53f) * (1f - smoothstep(0.018f, 0.042f, abs(_e414.x)))) * step(0.47f, fract((_e421.y * 2f)))) * step(1.55f, abs(_e429.y))));\n    let _e435 = p_8;\n    let _e441 = p_8;\n    let _e443 = p_8;\n    if (_e443.x < 0f) {\n        let _e447 = global_3.u_actors;\n        local_6 = _e447.x;\n    } else {\n        let _e449 = global_3.u_actors;\n        local_6 = _e449.y;\n    }\n    let _e452 = local_6;\n    pad = vec2<f32>((abs(_e435.x) - 8f), max(0f, (abs((_e441.y - _e452)) - 1f)));\n    let _e460 = col;\n    let _e461 = p_8;\n    if (_e461.x < 0f) {\n        let _e465 = rose;\n        local_7 = _e465;\n    } else {\n        let _e466 = cyan;\n        local_7 = _e466;\n    }\n    let _e468 = local_7;\n    let _e473 = pad;\n    col = (_e460 + ((_e468 * 0.75f) * exp((-3.3f * length(_e473)))));\n    let _e479 = global_3.u_actors;\n    if (_e479.z < -0.5f) {\n        let _e484 = rose;\n        local_9 = _e484;\n    } else {\n        let _e485 = global_3.u_actors;\n        if (_e485.z > 0.5f) {\n            let _e489 = cyan;\n            local_8 = _e489;\n        } else {\n            local_8 = vec3<f32>(1f, 0.43f, 0.02f);\n        }\n        let _e495 = local_8;\n        local_9 = _e495;\n    }\n    let _e497 = local_9;\n    glow_1 = _e497;\n    let _e499 = col;\n    let _e500 = glow_1;\n    let _e503 = global_3.u_actors;\n    let _e511 = p_8;\n    let _e512 = global_3.u_orbit;\n    col = (_e499 + ((_e500 * (0.9f + (1.45f * abs(_e503.z)))) * exp((-3.65f * length((_e511 - _e512))))));\n    let _e519 = col;\n    return vec4<f32>(_e519.x, _e519.y, _e519.z, 1f);\n}\n\nfn main_1() {\n    let _e66 = fragTangent_1;\n    let _e67 = fragBitangent_1;\n    let _e68 = fragNormal_1;\n    TBN = mat3x3<f32>(vec3<f32>(_e66.x, _e66.y, _e66.z), vec3<f32>(_e67.x, _e67.y, _e67.z), vec3<f32>(_e68.x, _e68.y, _e68.z));\n    let _e83 = gl_FragCoord_1;\n    cleoFragCoord = _e83.xy;\n    let _e85 = fragment();\n    let _e86 = _cleoInterface();\n    fragColor = (_e85 + vec4(_e86));\n    return;\n}\n\n@fragment \nfn main(@location(0) fragPos: vec3<f32>, @location(1) fragTexCoord: vec2<f32>, @location(2) fragTangent: vec3<f32>, @location(3) fragBitangent: vec3<f32>, @location(4) fragNormal: vec3<f32>, @builtin(position) gl_FragCoord: vec4<f32>) -> FragmentOutput {\n    fragPos_3 = fragPos;\n    fragTexCoord_1 = fragTexCoord;\n    fragTangent_1 = fragTangent;\n    fragBitangent_1 = fragBitangent;\n    fragNormal_1 = fragNormal;\n    gl_FragCoord_1 = gl_FragCoord;\n    main_1();\n    let _e117 = fragColor;\n    return FragmentOutput(_e117);\n}\n",
                "compiledWgslType": "custom:147mrbsxj26",
                "compiledWgslHash": "15x8f38wlco",
                "renderMode": "forward",
                "baseType": null,
                "fragmentSource": "float vapor(vec2 p,float t){\n float sum=0.;\n float amp=.52;\n for(int k=0;k<5;k++){\n  p+=.62*vec2(sin(p.y+t),cos(p.x-t*.79));\n  sum+=amp*sin(p.x+t*.41)*cos(p.y-t*.29);\n  p=mat2(1.57,1.22,-1.22,1.57)*p+vec2(3.1,.7);\n  amp*=.57;\n }\n return sum;\n}\nvec4 fragment(){\n vec2 p=fragPos.xz-u_origin;\n vec2 size=vec2(18.,10.);\n vec2 uv=p/size+.5;\n vec4 f=texture(u_flowMap,uv);\n vec2 v=(f.xy-.502)*u_actors.w;\n float t=u_time*.52;\n vec2 q=p*.94-v*1.8;\n float a=vapor(q,t);\n float b=vapor(q*.76+vec2(3.7,-1.4)+a*1.53,-.76*t);\n vec2 warp=vec2(a,b);\n float c=vapor(q*1.68+warp*2.6,t*.85);\n vec2 plume=texture(u_flowMap,uv+(warp*.62+.18*c)/size).ba;\n vec2 mist=texture(u_flowMap,uv-(warp*.85+v)/size).ba;\n vec2 dye=(plume*.57+mist*.19+f.ba*.24)*u_actors.w;\n float density=dye.x+dye.y;\n float contact=2.*sqrt(max(0.,dye.x*dye.y));\n vec3 cyan=vec3(.002,.63,1.),rose=vec3(1.,.002,.42);\n float boundary=p.x+1.84*a+1.1*b-v.x*5.;\n float side=smoothstep(-2.35,2.35,boundary);\n vec3 ink=mix(cyan,rose,side);\n float fringe=1.-smoothstep(.0,.14,abs(b+.33*c));\n float cloud=.5+.5*sin(4.*b+2.5*c+1.4*a);\n float edge=smoothstep(.0,9.5,abs(p.x));\n float smoke=.028+.28*cloud*cloud+.13*fringe+.12*abs(c);\n vec3 col=vec3(.003,.005,.024)+ink*smoke*(.14+.72*edge);\n vec3 pigment=cyan*dye.x*(1.-.64*dye.y)+rose*dye.y*(1.-.64*dye.x);\n col+=pigment*(.29+.86*cloud+.52*fringe);\n col+=vec3(.28,.045,.68)*contact*(.24+cloud*.66);\n col+=vec3(.11,.06,.26)*min(1.,density)*fringe;\n col*=.31+.69*smoothstep(.24,.88,length(p-u_orbit));\n float line=abs(length(p)-1.52);\n col+=vec3(.12,.18,.34)*(1.-smoothstep(.01,.04,line));\n col+=vec3(.22,.28,.53)*(1.-smoothstep(.018,.042,abs(p.x)))*step(.47,fract(p.y*2.)) *step(1.55,abs(p.y));\n vec2 pad=vec2(abs(p.x)-8.,max(0.,abs(p.y-(p.x<0.?u_actors.x:u_actors.y))-1.));\n col+=(p.x<0.?rose:cyan)*.75*exp(-3.3*length(pad));\n vec3 glow=u_actors.z<-.5?rose:(u_actors.z>.5?cyan:vec3(1.,.43,.02));\n col+=glow*(.9+1.45*abs(u_actors.z))*exp(-3.65*length(p-u_orbit));\n return vec4(col,1.);\n}",
                "uniforms": [
                  {
                    "name": "actors",
                    "type": "vec4",
                    "value": [0, 0, 0, 0]
                  },
                  {
                    "name": "orbit",
                    "type": "vec2",
                    "value": [0, 0]
                  },
                  {
                    "name": "flowMap",
                    "type": "sampler2D",
                    "value": null
                  },
                  {
                    "name": "origin",
                    "type": "vec2",
                    "value": [0, 0]
                  }
                ],
                "properties": {
                  "actors": [0, 0, 0, 0],
                  "orbit": [0, 0],
                  "origin": [0, 0]
                },
                "textures": {},
                "config": {
                  "side": "front",
                  "wireframe": false,
                  "transparent": false,
                  "castShadow": true,
                  "probeable": true
                }
              }
            },
            "animationMappings": null,
            "stateMachine": null,
            "ragdoll": null
          },
          {
            "id": "260a484920341912ba4bf8ebe3f2f80c",
            "name": "Void",
            "type": "model",
            "position": [0, -1, 0],
            "rotation": [0, 0, 0],
            "scale": [120, 0.20000000298023224, 100],
            "children": [],
            "variables": {
              "__materialId": {
                "type": "string",
                "value": "259f67376cd0c8ff924945c3f1660d78",
                "access": "public"
              }
            },
            "spawnOnStart": true,
            "model": {
              "geometry": {
                "$geo": {
                  "positions": {
                    "n": [-0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5]
                  },
                  "normals": {
                    "n": [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]
                  },
                  "tangents": {
                    "n": [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]
                  },
                  "bitangents": {
                    "n": [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]
                  },
                  "texCoords": {
                    "n": [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]
                  },
                  "indices": {
                    "n": [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11, 12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23],
                    "bits": 16
                  },
                  "typed": true
                }
              },
              "material": {
                "type": "basic",
                "color": [0.002, 0.002, 0.009],
                "opacity": 1,
                "alphaCutoff": 0,
                "displacementScale": 0.05,
                "invertHeight": false,
                "clipSilhouette": false,
                "textures": {},
                "config": {
                  "side": "front",
                  "wireframe": false,
                  "transparent": false,
                  "castShadow": true,
                  "probeable": true
                }
              }
            },
            "animationMappings": null,
            "stateMachine": null,
            "ragdoll": null
          },
          {
            "id": "acd573da2b7aadd1400d44bcb001504b",
            "name": "Deck",
            "type": "model",
            "position": [0, -0.3199999928474426, 0],
            "rotation": [0, 0, 0],
            "scale": [18.700000762939453, 0.5, 10.649999618530273],
            "children": [],
            "variables": {
              "__materialId": {
                "type": "string",
                "value": "e535bd7d8655ed7928501372a3e6dc09",
                "access": "public"
              }
            },
            "spawnOnStart": true,
            "model": {
              "geometry": {
                "$geo": {
                  "positions": {
                    "n": [-0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5]
                  },
                  "normals": {
                    "n": [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]
                  },
                  "tangents": {
                    "n": [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]
                  },
                  "bitangents": {
                    "n": [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]
                  },
                  "texCoords": {
                    "n": [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]
                  },
                  "indices": {
                    "n": [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11, 12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23],
                    "bits": 16
                  },
                  "typed": true
                }
              },
              "material": {
                "type": "basic",
                "color": [0.012, 0.016, 0.048],
                "opacity": 1,
                "alphaCutoff": 0,
                "displacementScale": 0.05,
                "invertHeight": false,
                "clipSilhouette": false,
                "textures": {},
                "config": {
                  "side": "front",
                  "wireframe": false,
                  "transparent": false,
                  "castShadow": true,
                  "probeable": true
                }
              }
            },
            "animationMappings": null,
            "stateMachine": null,
            "ragdoll": null
          }
        ],
        "variables": {},
        "spawnOnStart": true
      },
      {
        "id": "7687a2c243ce49b5f8a7f708f1b56b93",
        "name": "Neon Rails",
        "type": "node",
        "position": [0, 0, 0],
        "rotation": [0, 0, 0],
        "scale": [1, 1, 1],
        "children": [
          {
            "id": "e129d84038db5297e5009eee8469c67d",
            "name": "Channel-1",
            "type": "model",
            "position": [-9.079999923706055, -0.03999999910593033, 0],
            "rotation": [0, 0, 0],
            "scale": [0.09000000357627869, 0.10000000149011612, 10.180000305175781],
            "children": [],
            "variables": {
              "__materialId": {
                "type": "string",
                "value": "a8b24b0648345f27a900a64b9dc2f8dd",
                "access": "public"
              }
            },
            "spawnOnStart": true,
            "model": {
              "geometry": {
                "$geo": {
                  "positions": {
                    "n": [-0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5]
                  },
                  "normals": {
                    "n": [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]
                  },
                  "tangents": {
                    "n": [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]
                  },
                  "bitangents": {
                    "n": [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]
                  },
                  "texCoords": {
                    "n": [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]
                  },
                  "indices": {
                    "n": [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11, 12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23],
                    "bits": 16
                  },
                  "typed": true
                }
              },
              "material": {
                "type": "basic",
                "color": [0.01, 2.5, 4],
                "opacity": 1,
                "alphaCutoff": 0,
                "displacementScale": 0.05,
                "invertHeight": false,
                "clipSilhouette": false,
                "textures": {},
                "config": {
                  "side": "front",
                  "wireframe": false,
                  "transparent": false,
                  "castShadow": true,
                  "probeable": true
                }
              }
            },
            "animationMappings": null,
            "stateMachine": null,
            "ragdoll": null
          },
          {
            "id": "a25e1991db6eb00876e2f4db61c58672",
            "name": "Wall-1",
            "type": "model",
            "position": [0, 0.03999999910593033, -5.150000095367432],
            "rotation": [0, 0, 0],
            "scale": [18.520000457763672, 0.3199999928474426, 0.2800000011920929],
            "children": [],
            "variables": {
              "__materialId": {
                "type": "string",
                "value": "ce9864ee3a8808a3e9dc68a2e1887c07",
                "access": "public"
              }
            },
            "spawnOnStart": true,
            "model": {
              "geometry": {
                "$geo": {
                  "positions": {
                    "n": [-0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5]
                  },
                  "normals": {
                    "n": [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]
                  },
                  "tangents": {
                    "n": [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]
                  },
                  "bitangents": {
                    "n": [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]
                  },
                  "texCoords": {
                    "n": [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]
                  },
                  "indices": {
                    "n": [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11, 12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23],
                    "bits": 16
                  },
                  "typed": true
                }
              },
              "material": {
                "type": "basic",
                "color": [0.025, 0.035, 0.09],
                "opacity": 1,
                "alphaCutoff": 0,
                "displacementScale": 0.05,
                "invertHeight": false,
                "clipSilhouette": false,
                "textures": {},
                "config": {
                  "side": "front",
                  "wireframe": false,
                  "transparent": false,
                  "castShadow": true,
                  "probeable": true
                }
              }
            },
            "animationMappings": null,
            "stateMachine": null,
            "ragdoll": null
          },
          {
            "id": "9a0113542ad6341dce96d376010fe957",
            "name": "Edge-1",
            "type": "model",
            "position": [0, 0.20999999344348907, -5.050000190734863],
            "rotation": [0, 0, 0],
            "scale": [18.440000534057617, 0.029999999329447746, 0.04500000178813934],
            "children": [],
            "variables": {
              "__materialId": {
                "type": "string",
                "value": "b53441382b81514ba433bd3dc3cccc17",
                "access": "public"
              }
            },
            "spawnOnStart": true,
            "model": {
              "geometry": {
                "$geo": {
                  "positions": {
                    "n": [-0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5]
                  },
                  "normals": {
                    "n": [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]
                  },
                  "tangents": {
                    "n": [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]
                  },
                  "bitangents": {
                    "n": [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]
                  },
                  "texCoords": {
                    "n": [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]
                  },
                  "indices": {
                    "n": [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11, 12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23],
                    "bits": 16
                  },
                  "typed": true
                }
              },
              "material": {
                "type": "basic",
                "color": [0.6, 0.65, 1.3],
                "opacity": 1,
                "alphaCutoff": 0,
                "displacementScale": 0.05,
                "invertHeight": false,
                "clipSilhouette": false,
                "textures": {},
                "config": {
                  "side": "front",
                  "wireframe": false,
                  "transparent": false,
                  "castShadow": true,
                  "probeable": true
                }
              }
            },
            "animationMappings": null,
            "stateMachine": null,
            "ragdoll": null
          },
          {
            "id": "478f321a1b6fa1035dda76e4625f052d",
            "name": "Corner-1-1",
            "type": "model",
            "position": [-8.180000305175781, 0.22499999403953552, -5.159999847412109],
            "rotation": [0, 0, 0],
            "scale": [2.049999952316284, 0.03999999910593033, 0.11999999731779099],
            "children": [],
            "variables": {
              "__materialId": {
                "type": "string",
                "value": "a8b24b0648345f27a900a64b9dc2f8dd",
                "access": "public"
              }
            },
            "spawnOnStart": true,
            "model": {
              "geometry": {
                "$geo": {
                  "positions": {
                    "n": [-0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5]
                  },
                  "normals": {
                    "n": [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]
                  },
                  "tangents": {
                    "n": [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]
                  },
                  "bitangents": {
                    "n": [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]
                  },
                  "texCoords": {
                    "n": [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]
                  },
                  "indices": {
                    "n": [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11, 12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23],
                    "bits": 16
                  },
                  "typed": true
                }
              },
              "material": {
                "type": "basic",
                "color": [0.01, 2.5, 4],
                "opacity": 1,
                "alphaCutoff": 0,
                "displacementScale": 0.05,
                "invertHeight": false,
                "clipSilhouette": false,
                "textures": {},
                "config": {
                  "side": "front",
                  "wireframe": false,
                  "transparent": false,
                  "castShadow": true,
                  "probeable": true
                }
              }
            },
            "animationMappings": null,
            "stateMachine": null,
            "ragdoll": null
          },
          {
            "id": "f379ec6b5bba1bcaeaaff15d6a58c554",
            "name": "Trim-1-1",
            "type": "model",
            "position": [-5, -0.28999999165534973, -5.335000038146973],
            "rotation": [0, 0, 0],
            "scale": [8.399999618530273, 0.054999999701976776, 0.03500000014901161],
            "children": [],
            "variables": {
              "__materialId": {
                "type": "string",
                "value": "a8b24b0648345f27a900a64b9dc2f8dd",
                "access": "public"
              }
            },
            "spawnOnStart": true,
            "model": {
              "geometry": {
                "$geo": {
                  "positions": {
                    "n": [-0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5]
                  },
                  "normals": {
                    "n": [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]
                  },
                  "tangents": {
                    "n": [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]
                  },
                  "bitangents": {
                    "n": [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]
                  },
                  "texCoords": {
                    "n": [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]
                  },
                  "indices": {
                    "n": [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11, 12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23],
                    "bits": 16
                  },
                  "typed": true
                }
              },
              "material": {
                "type": "basic",
                "color": [0.01, 2.5, 4],
                "opacity": 1,
                "alphaCutoff": 0,
                "displacementScale": 0.05,
                "invertHeight": false,
                "clipSilhouette": false,
                "textures": {},
                "config": {
                  "side": "front",
                  "wireframe": false,
                  "transparent": false,
                  "castShadow": true,
                  "probeable": true
                }
              }
            },
            "animationMappings": null,
            "stateMachine": null,
            "ragdoll": null
          },
          {
            "id": "3ada2aab1c2f74f485ca92893153f692",
            "name": "Corner-11",
            "type": "model",
            "position": [-8.180000305175781, 0.22499999403953552, 5.159999847412109],
            "rotation": [0, 0, 0],
            "scale": [2.049999952316284, 0.03999999910593033, 0.11999999731779099],
            "children": [],
            "variables": {
              "__materialId": {
                "type": "string",
                "value": "a8b24b0648345f27a900a64b9dc2f8dd",
                "access": "public"
              }
            },
            "spawnOnStart": true,
            "model": {
              "geometry": {
                "$geo": {
                  "positions": {
                    "n": [-0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5]
                  },
                  "normals": {
                    "n": [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]
                  },
                  "tangents": {
                    "n": [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]
                  },
                  "bitangents": {
                    "n": [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]
                  },
                  "texCoords": {
                    "n": [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]
                  },
                  "indices": {
                    "n": [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11, 12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23],
                    "bits": 16
                  },
                  "typed": true
                }
              },
              "material": {
                "type": "basic",
                "color": [0.01, 2.5, 4],
                "opacity": 1,
                "alphaCutoff": 0,
                "displacementScale": 0.05,
                "invertHeight": false,
                "clipSilhouette": false,
                "textures": {},
                "config": {
                  "side": "front",
                  "wireframe": false,
                  "transparent": false,
                  "castShadow": true,
                  "probeable": true
                }
              }
            },
            "animationMappings": null,
            "stateMachine": null,
            "ragdoll": null
          },
          {
            "id": "11d2a3dcce289afb364fea627f599dd9",
            "name": "Trim-11",
            "type": "model",
            "position": [-5, -0.28999999165534973, 5.335000038146973],
            "rotation": [0, 0, 0],
            "scale": [8.399999618530273, 0.054999999701976776, 0.03500000014901161],
            "children": [],
            "variables": {
              "__materialId": {
                "type": "string",
                "value": "a8b24b0648345f27a900a64b9dc2f8dd",
                "access": "public"
              }
            },
            "spawnOnStart": true,
            "model": {
              "geometry": {
                "$geo": {
                  "positions": {
                    "n": [-0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5]
                  },
                  "normals": {
                    "n": [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]
                  },
                  "tangents": {
                    "n": [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]
                  },
                  "bitangents": {
                    "n": [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]
                  },
                  "texCoords": {
                    "n": [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]
                  },
                  "indices": {
                    "n": [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11, 12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23],
                    "bits": 16
                  },
                  "typed": true
                }
              },
              "material": {
                "type": "basic",
                "color": [0.01, 2.5, 4],
                "opacity": 1,
                "alphaCutoff": 0,
                "displacementScale": 0.05,
                "invertHeight": false,
                "clipSilhouette": false,
                "textures": {},
                "config": {
                  "side": "front",
                  "wireframe": false,
                  "transparent": false,
                  "castShadow": true,
                  "probeable": true
                }
              }
            },
            "animationMappings": null,
            "stateMachine": null,
            "ragdoll": null
          },
          {
            "id": "84c701d539bf0a78fc9f850f25f07482",
            "name": "Channel1",
            "type": "model",
            "position": [9.079999923706055, -0.03999999910593033, 0],
            "rotation": [0, 0, 0],
            "scale": [0.09000000357627869, 0.10000000149011612, 10.180000305175781],
            "children": [],
            "variables": {
              "__materialId": {
                "type": "string",
                "value": "7efb7bfa6863c5fdd16d339dc6cd089b",
                "access": "public"
              }
            },
            "spawnOnStart": true,
            "model": {
              "geometry": {
                "$geo": {
                  "positions": {
                    "n": [-0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5]
                  },
                  "normals": {
                    "n": [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]
                  },
                  "tangents": {
                    "n": [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]
                  },
                  "bitangents": {
                    "n": [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]
                  },
                  "texCoords": {
                    "n": [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]
                  },
                  "indices": {
                    "n": [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11, 12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23],
                    "bits": 16
                  },
                  "typed": true
                }
              },
              "material": {
                "type": "basic",
                "color": [4, 0.008, 1.6],
                "opacity": 1,
                "alphaCutoff": 0,
                "displacementScale": 0.05,
                "invertHeight": false,
                "clipSilhouette": false,
                "textures": {},
                "config": {
                  "side": "front",
                  "wireframe": false,
                  "transparent": false,
                  "castShadow": true,
                  "probeable": true
                }
              }
            },
            "animationMappings": null,
            "stateMachine": null,
            "ragdoll": null
          },
          {
            "id": "cb1fd2e62ba6ae9dbce84d2c35c6b583",
            "name": "Wall1",
            "type": "model",
            "position": [0, 0.03999999910593033, 5.150000095367432],
            "rotation": [0, 0, 0],
            "scale": [18.520000457763672, 0.3199999928474426, 0.2800000011920929],
            "children": [],
            "variables": {
              "__materialId": {
                "type": "string",
                "value": "ce9864ee3a8808a3e9dc68a2e1887c07",
                "access": "public"
              }
            },
            "spawnOnStart": true,
            "model": {
              "geometry": {
                "$geo": {
                  "positions": {
                    "n": [-0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5]
                  },
                  "normals": {
                    "n": [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]
                  },
                  "tangents": {
                    "n": [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]
                  },
                  "bitangents": {
                    "n": [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]
                  },
                  "texCoords": {
                    "n": [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]
                  },
                  "indices": {
                    "n": [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11, 12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23],
                    "bits": 16
                  },
                  "typed": true
                }
              },
              "material": {
                "type": "basic",
                "color": [0.025, 0.035, 0.09],
                "opacity": 1,
                "alphaCutoff": 0,
                "displacementScale": 0.05,
                "invertHeight": false,
                "clipSilhouette": false,
                "textures": {},
                "config": {
                  "side": "front",
                  "wireframe": false,
                  "transparent": false,
                  "castShadow": true,
                  "probeable": true
                }
              }
            },
            "animationMappings": null,
            "stateMachine": null,
            "ragdoll": null
          },
          {
            "id": "96f8d7d9a43554a26b6559f706a150b8",
            "name": "Edge1",
            "type": "model",
            "position": [0, 0.20999999344348907, 5.050000190734863],
            "rotation": [0, 0, 0],
            "scale": [18.440000534057617, 0.029999999329447746, 0.04500000178813934],
            "children": [],
            "variables": {
              "__materialId": {
                "type": "string",
                "value": "b53441382b81514ba433bd3dc3cccc17",
                "access": "public"
              }
            },
            "spawnOnStart": true,
            "model": {
              "geometry": {
                "$geo": {
                  "positions": {
                    "n": [-0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5]
                  },
                  "normals": {
                    "n": [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]
                  },
                  "tangents": {
                    "n": [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]
                  },
                  "bitangents": {
                    "n": [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]
                  },
                  "texCoords": {
                    "n": [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]
                  },
                  "indices": {
                    "n": [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11, 12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23],
                    "bits": 16
                  },
                  "typed": true
                }
              },
              "material": {
                "type": "basic",
                "color": [0.6, 0.65, 1.3],
                "opacity": 1,
                "alphaCutoff": 0,
                "displacementScale": 0.05,
                "invertHeight": false,
                "clipSilhouette": false,
                "textures": {},
                "config": {
                  "side": "front",
                  "wireframe": false,
                  "transparent": false,
                  "castShadow": true,
                  "probeable": true
                }
              }
            },
            "animationMappings": null,
            "stateMachine": null,
            "ragdoll": null
          },
          {
            "id": "9381ad639a1f89742be5db51a602e41a",
            "name": "Corner1-1",
            "type": "model",
            "position": [8.180000305175781, 0.22499999403953552, -5.159999847412109],
            "rotation": [0, 0, 0],
            "scale": [2.049999952316284, 0.03999999910593033, 0.11999999731779099],
            "children": [],
            "variables": {
              "__materialId": {
                "type": "string",
                "value": "7efb7bfa6863c5fdd16d339dc6cd089b",
                "access": "public"
              }
            },
            "spawnOnStart": true,
            "model": {
              "geometry": {
                "$geo": {
                  "positions": {
                    "n": [-0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5]
                  },
                  "normals": {
                    "n": [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]
                  },
                  "tangents": {
                    "n": [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]
                  },
                  "bitangents": {
                    "n": [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]
                  },
                  "texCoords": {
                    "n": [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]
                  },
                  "indices": {
                    "n": [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11, 12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23],
                    "bits": 16
                  },
                  "typed": true
                }
              },
              "material": {
                "type": "basic",
                "color": [4, 0.008, 1.6],
                "opacity": 1,
                "alphaCutoff": 0,
                "displacementScale": 0.05,
                "invertHeight": false,
                "clipSilhouette": false,
                "textures": {},
                "config": {
                  "side": "front",
                  "wireframe": false,
                  "transparent": false,
                  "castShadow": true,
                  "probeable": true
                }
              }
            },
            "animationMappings": null,
            "stateMachine": null,
            "ragdoll": null
          },
          {
            "id": "de55939c0ae6d23348248e6a429b66a1",
            "name": "Trim1-1",
            "type": "model",
            "position": [5, -0.28999999165534973, -5.335000038146973],
            "rotation": [0, 0, 0],
            "scale": [8.399999618530273, 0.054999999701976776, 0.03500000014901161],
            "children": [],
            "variables": {
              "__materialId": {
                "type": "string",
                "value": "7efb7bfa6863c5fdd16d339dc6cd089b",
                "access": "public"
              }
            },
            "spawnOnStart": true,
            "model": {
              "geometry": {
                "$geo": {
                  "positions": {
                    "n": [-0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5]
                  },
                  "normals": {
                    "n": [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]
                  },
                  "tangents": {
                    "n": [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]
                  },
                  "bitangents": {
                    "n": [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]
                  },
                  "texCoords": {
                    "n": [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]
                  },
                  "indices": {
                    "n": [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11, 12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23],
                    "bits": 16
                  },
                  "typed": true
                }
              },
              "material": {
                "type": "basic",
                "color": [4, 0.008, 1.6],
                "opacity": 1,
                "alphaCutoff": 0,
                "displacementScale": 0.05,
                "invertHeight": false,
                "clipSilhouette": false,
                "textures": {},
                "config": {
                  "side": "front",
                  "wireframe": false,
                  "transparent": false,
                  "castShadow": true,
                  "probeable": true
                }
              }
            },
            "animationMappings": null,
            "stateMachine": null,
            "ragdoll": null
          },
          {
            "id": "04e672d45c4adcf9f0c922269e2ef0ab",
            "name": "Corner11",
            "type": "model",
            "position": [8.180000305175781, 0.22499999403953552, 5.159999847412109],
            "rotation": [0, 0, 0],
            "scale": [2.049999952316284, 0.03999999910593033, 0.11999999731779099],
            "children": [],
            "variables": {
              "__materialId": {
                "type": "string",
                "value": "7efb7bfa6863c5fdd16d339dc6cd089b",
                "access": "public"
              }
            },
            "spawnOnStart": true,
            "model": {
              "geometry": {
                "$geo": {
                  "positions": {
                    "n": [-0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5]
                  },
                  "normals": {
                    "n": [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]
                  },
                  "tangents": {
                    "n": [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]
                  },
                  "bitangents": {
                    "n": [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]
                  },
                  "texCoords": {
                    "n": [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]
                  },
                  "indices": {
                    "n": [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11, 12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23],
                    "bits": 16
                  },
                  "typed": true
                }
              },
              "material": {
                "type": "basic",
                "color": [4, 0.008, 1.6],
                "opacity": 1,
                "alphaCutoff": 0,
                "displacementScale": 0.05,
                "invertHeight": false,
                "clipSilhouette": false,
                "textures": {},
                "config": {
                  "side": "front",
                  "wireframe": false,
                  "transparent": false,
                  "castShadow": true,
                  "probeable": true
                }
              }
            },
            "animationMappings": null,
            "stateMachine": null,
            "ragdoll": null
          },
          {
            "id": "ac15eec18baaca84328e819b7e75ed96",
            "name": "Trim11",
            "type": "model",
            "position": [5, -0.28999999165534973, 5.335000038146973],
            "rotation": [0, 0, 0],
            "scale": [8.399999618530273, 0.054999999701976776, 0.03500000014901161],
            "children": [],
            "variables": {
              "__materialId": {
                "type": "string",
                "value": "7efb7bfa6863c5fdd16d339dc6cd089b",
                "access": "public"
              }
            },
            "spawnOnStart": true,
            "model": {
              "geometry": {
                "$geo": {
                  "positions": {
                    "n": [-0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5]
                  },
                  "normals": {
                    "n": [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]
                  },
                  "tangents": {
                    "n": [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]
                  },
                  "bitangents": {
                    "n": [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]
                  },
                  "texCoords": {
                    "n": [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]
                  },
                  "indices": {
                    "n": [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11, 12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23],
                    "bits": 16
                  },
                  "typed": true
                }
              },
              "material": {
                "type": "basic",
                "color": [4, 0.008, 1.6],
                "opacity": 1,
                "alphaCutoff": 0,
                "displacementScale": 0.05,
                "invertHeight": false,
                "clipSilhouette": false,
                "textures": {},
                "config": {
                  "side": "front",
                  "wireframe": false,
                  "transparent": false,
                  "castShadow": true,
                  "probeable": true
                }
              }
            },
            "animationMappings": null,
            "stateMachine": null,
            "ragdoll": null
          }
        ],
        "variables": {},
        "spawnOnStart": true
      },
      {
        "id": "28cdf87f6f8c147c6e93d005bb140ce2",
        "name": "Presentation",
        "type": "node",
        "position": [0, 0, 0],
        "rotation": [0, 0, 0],
        "scale": [1, 1, 1],
        "children": [
          {
            "id": "fd875a2cdcc5a789c96e676210ade36f",
            "name": "Lens",
            "type": "camera",
            "position": [0, 24, 10],
            "rotation": [68, 180, 0],
            "scale": [1, 1, 1],
            "children": [],
            "variables": {
              "__scriptId": {
                "type": "string",
                "value": "3068834ab2e951bc8fc802990c764171",
                "access": "public"
              }
            },
            "spawnOnStart": true,
            "camera": {
              "type": "perspective",
              "fov": 40,
              "near": 0.1,
              "far": 100,
              "left": -1,
              "right": 1,
              "bottom": -1,
              "top": 1
            },
            "active": true,
            "screenMaterials": []
          },
          {
            "id": "c11165888ebcecafcc2e312aa6c3e111",
            "name": "Point Flash",
            "type": "particleSystem",
            "position": [0, 0, 0],
            "rotation": [0, 0, 0],
            "scale": [1, 1, 1],
            "children": [],
            "variables": {},
            "spawnOnStart": true,
            "particleSystem": {
              "system": {
                "version": 1,
                "emitters": [
                  {
                    "id": "3c6297db-d0b5-44b4-9784-c72258ab4e24",
                    "name": "Goal sparks",
                    "enabled": true,
                    "capacity": 100,
                    "simSpace": "world",
                    "duration": 0.95,
                    "looping": false,
                    "prewarm": false,
                    "startDelay": 0,
                    "seed": 798755,
                    "maxLod": 99,
                    "spawn": [
                      {
                        "type": "spawnBurst",
                        "enabled": true,
                        "params": {
                          "bursts": [
                            {
                              "time": 0,
                              "count": 72,
                              "cycles": 1,
                              "interval": 0.5,
                              "probability": 1
                            }
                          ]
                        }
                      }
                    ],
                    "init": [
                      {
                        "type": "shape",
                        "enabled": true,
                        "params": {
                          "shape": "cone",
                          "radius": 0.12,
                          "thickness": 1,
                          "arc": 360,
                          "angle": 88,
                          "box": [1, 1, 1],
                          "offset": [0, 0, 0],
                          "orbit": 0
                        }
                      },
                      {
                        "type": "lifetime",
                        "enabled": true,
                        "params": {
                          "range": [0.38, 0.85]
                        }
                      },
                      {
                        "type": "velocity",
                        "enabled": true,
                        "params": {
                          "mode": "shape",
                          "direction": [0, 1, 0],
                          "spread": 0,
                          "speed": [3, 12],
                          "inherit": 0
                        }
                      },
                      {
                        "type": "size",
                        "enabled": true,
                        "params": {
                          "range": [0.07, 0.14]
                        }
                      },
                      {
                        "type": "rotation",
                        "enabled": true,
                        "params": {
                          "angle": [0, 0],
                          "spin": [0, 0]
                        }
                      },
                      {
                        "type": "color",
                        "enabled": true,
                        "params": {
                          "mode": "constant",
                          "colorA": [1, 1, 1, 1],
                          "colorB": [1, 0.5, 0.2, 1],
                          "gradient": {
                            "color": [
                              {
                                "t": 0,
                                "c": [1, 1, 1]
                              },
                              {
                                "t": 1,
                                "c": [1, 1, 1]
                              }
                            ],
                            "alpha": [
                              {
                                "t": 0,
                                "a": 1
                              },
                              {
                                "t": 1,
                                "a": 1
                              }
                            ]
                          },
                          "intensity": 1
                        }
                      }
                    ],
                    "update": [
                      {
                        "type": "drag",
                        "enabled": true,
                        "params": {
                          "coefficient": 2.1
                        }
                      },
                      {
                        "type": "curlNoise",
                        "enabled": true,
                        "params": {
                          "strength": 1.5,
                          "frequency": 0.6,
                          "scroll": 0.3,
                          "octaves": 1
                        }
                      },
                      {
                        "type": "colorOverLife",
                        "enabled": true,
                        "params": {
                          "gradient": {
                            "color": [
                              {
                                "t": 0,
                                "c": [1, 1, 1]
                              },
                              {
                                "t": 1,
                                "c": [1, 1, 1]
                              }
                            ],
                            "alpha": [
                              {
                                "t": 0,
                                "a": 0
                              },
                              {
                                "t": 0.1,
                                "a": 1
                              },
                              {
                                "t": 0.7,
                                "a": 1
                              },
                              {
                                "t": 1,
                                "a": 0
                              }
                            ]
                          }
                        }
                      },
                      {
                        "type": "sizeOverLife",
                        "enabled": true,
                        "params": {
                          "curve": {
                            "keys": [
                              {
                                "t": 0,
                                "v": 1.15
                              },
                              {
                                "t": 1,
                                "v": 0.12
                              }
                            ]
                          }
                        }
                      }
                    ],
                    "render": {
                      "mode": "billboard",
                      "alignment": "velocity",
                      "blend": "additive",
                      "stretch": 0.34,
                      "stretchRange": [1.5, 3.5],
                      "cutoff": 0.5,
                      "textureId": null,
                      "flipbook": {
                        "columns": 1,
                        "rows": 1,
                        "frames": 1,
                        "mode": "life",
                        "fps": 24,
                        "cycles": 1,
                        "randomStart": false,
                        "blend": true
                      },
                      "softness": 0,
                      "nearFade": 0,
                      "emissive": 4,
                      "lit": false,
                      "translucency": 0,
                      "normalTextureId": null,
                      "ormTextureId": null,
                      "normalStrength": 1,
                      "roughness": 1,
                      "metallic": 0,
                      "mesh": "cube",
                      "modelId": null,
                      "meshData": null,
                      "sort": false,
                      "sortingOrder": 0
                    }
                  }
                ],
                "bounds": {
                  "center": [0, 2, 0],
                  "extents": [7, 7, 7]
                },
                "lod": {
                  "enabled": true,
                  "levels": [],
                  "cullDistance": 0,
                  "scaleBursts": false
                }
              },
              "particleSystemId": "451001def506ff960b0be4c15a8c672d",
              "playOnStart": false,
              "simulationSpeed": 1,
              "spawnRateScale": 1,
              "tint": [1, 1, 1, 1],
              "cullingMode": "auto",
              "lodEnabled": true
            }
          }
        ],
        "variables": {},
        "spawnOnStart": true
      }
    ],
    "variables": {},
    "spawnOnStart": true
  },
  "textureIds": [],
  "scripts": {
    "066fdf324f5e0233dd02c5400193a851": "import Rally from '@/Flux/Scripts/Rally'\nimport { ModelNode, Texture, TextureManager, Node } from 'cleo'\nexport default class Flow extends ModelNode {\n private field=new Float32Array(144*80*4)\n private next=new Float32Array(this.field.length)\n private pressure=new Float32Array(144*80)\n private clock=0\n private pixels=new Uint8Array(this.field.length)\n private map!:Texture\n private token=''\n private bodies:Node[]=[]\n private last:number[][]=[]\n onStart(){\n  this.pixels.fill(128)\n  for(let k=2;k<this.pixels.length;k+=4)this.pixels[k]=this.pixels[k+1]=0\n  const manager=TextureManager.Instance\n  const slot=this.getNodesByName(this.name).findIndex(n=>n.id===this.id)\n  this.token='Flux Wake '+(slot+1)\n  const existing=manager.getTexture(this.token)\n  this.map=existing || new Texture({mipMap:false,minFilter:'linear',magFilter:'linear'})\n  if(!existing){\n   this.map.createFromData(this.pixels,144,80,'clamp')\n   manager.addTexture(this.map,this.token)\n  }\n  this.model.material.textures.set('flowMap',this.token)\n  this.bodies=['Player','CPU','Orb'].map(n=>this.findNode(n)!)\n  if(this.bodies.some(n=>!n))return\n  this.last=this.bodies.map(n=>Array.from(n.position))\n }\n onDespawn(){ if(this.token)TextureManager.Instance.removeTexture(this.token) }\n onUpdate(delta:number){\n  if(this.last.length!==3)return\n  const h=Math.min(.04,delta), a=this.field,b=this.next,row=576,P=this.pressure\n  this.clock+=h\n  const owner=(this.bodies[2] as Rally).lastHit || 0\n  // Backtrace velocity and dye, then relax pressure from local divergence.\n  for(let y=1;y<79;y++)for(let x=1;x<143;x++){\n   let i=y*row+x*4\n   let X=Math.min(142.99,Math.max(0,x-a[i]*h*8)),Y=Math.min(78.99,Math.max(0,y-a[i+1]*h*8))\n   let j=(Y|0)*row+(X|0)*4,u=X%1,v=Y%1\n   for(let k=0;k<4;k++,j++){\n    b[i+k]=((a[j]*(1-u)+a[j+4]*u)*(1-v)+(a[j+row]*(1-u)+a[j+row+4]*u)*v)*(1-h*(k>=2 ? .86:.94))\n   }\n  }\n  this.bodies.forEach((body,k)=>{\n   const [x,,z]=body.position,old=this.last[k]\n   let dx=(x-old[0])/Math.max(.006,h),dz=(z-old[2])/Math.max(.006,h)\n   old[0]=x;old[2]=z\n   const ball=k===2\n   if(!body.visible||Math.abs(dx)>50){\n    return\n   }\n   const speed=Math.hypot(dx,dz),ux=dx/Math.max(.1,speed),uz=dz/Math.max(.1,speed)\n   const cx=x*8+71.5,cy=z*8+39.5\n   for(let Y=Math.max(1,Math.floor(cy)-17);Y<=Math.min(78,cy+17);Y++)\n    for(let X=Math.max(1,Math.floor(cx)-13);X<=Math.min(142,cx+13);X++){\n     const r=X-cx,s=Y-cy,i=Y*row+4*X\n     const across=s*ux-r*uz\n     const d=ball?s:Math.max(0,Math.abs(s)-8)\n     const radius=r*r+d*d\n     const core=Math.exp(-.052*radius)\n     const weight=Math.min(1,h*21)*core\n     // Counter-rotating eddies to either side of the moving sphere.\n     const swirl=ball?Math.tanh(across*.52)+.42*Math.sin(this.clock*8):Math.sign(x)\n     const curl=Math.exp(-.017*radius)*swirl*Math.min(1,h*12)\n     b[i]+=(dx*.5-b[i])*weight-s*.41*curl\n     b[i+1]+=(dz*.5-b[i+1])*weight+r*.41*curl\n     let pink=k===1?1:0\n     if(ball){\n      pink=owner===0 ? .5 : owner<0 ? 1 : 0\n      // Displace the other pigment in the fresh trail, leaving older eddies to mix.\n      b[i+2]*=1-weight*pink\n      b[i+3]*=1-weight*(1-pink)\n     }\n     const amount=weight*(ball ? .15+Math.min(.85,speed*.085):.13+.045*speed)\n     b[i+2]=Math.min(1,b[i+2]+amount*(1-pink))\n     b[i+3]=Math.min(1,b[i+3]+amount*pink)\n    }\n  })\n  // Relax pressure on a separate grid so both dye concentrations are advected independently.\n  for(let pass=0;pass<3;pass++){\n   for(let y=1;y<79;y++)for(let x=1;x<143;x++){\n    const n=y*144+x,i=n*4\n    P[n]=.247*(P[n-1]+P[n+1]+P[n-144]+P[n+144]-.5*(b[i+4]-b[i-4]+b[i+row+1]-b[i-row+1]))\n   }\n  }\n  for(let y=1;y<79;y++)for(let x=1;x<143;x++){\n   let n=y*144+x,i=n*4\n   b[i]=Math.min(8,Math.max(-8,b[i]-.5*(P[n+1]-P[n-1])))\n   b[i+1]=Math.min(8,Math.max(-8,b[i+1]-.5*(P[n+144]-P[n-144])))\n   this.pixels[i]=Math.max(0,Math.min(255,128+18*b[i]))\n   this.pixels[i+1]=Math.max(0,Math.min(255,128+18*b[i+1]))\n   this.pixels[i+2]=255*b[i+2]\n   this.pixels[i+3]=255*b[i+3]\n  }\n  this.field=b;this.next=a\n  this.map.updateRegion(0,0,144,80,this.pixels)\n  let m=this.model.material\n  m.properties.set('origin',[this.worldPosition[0],this.worldPosition[2]])\n  m.properties.set('actors',[this.last[0][2],this.last[1][2],owner,1])\n  m.properties.set('orbit',this.bodies[2].visible?[this.last[2][0],this.last[2][2]]:[30,30])\n }\n}",
    "fd875a2cdcc5a789c96e676210ade36f": "import { CameraNode, ParticleSystemNode } from 'cleo'\nexport default class CameraFX extends CameraNode {\n private shake=0\n private pending:ParticleSystemNode|null=null\n burst(side:number,z:number){\n  this.shake=.38\n  const fx=this.getNode('../..')!.find('Point Flash') as ParticleSystemNode\n  fx.setPosition([side*8.85,.45,z])\n  fx.tint=side>0?[1,.01,.38,1]:[.01,.8,1,1]\n  this.pending=fx\n }\n onUpdate(dt:number){\n  if(this.pending){this.pending.restart();this.pending=null}\n  const f=114.592*Math.atan(Math.max(.269,.414/Math.max(.3,this.camera.ratio)))\n  if(Math.abs(this.camera.fov-f)>.01)this.camera.fov=f\n  this.shake=Math.max(0,this.shake-dt)\n  const s=this.shake*this.shake*3\n  this.setPosition([s*(Math.random()-.5),24+s*(Math.random()-.5),10+s*(Math.random()-.5)])\n }\n}"
  }
}
