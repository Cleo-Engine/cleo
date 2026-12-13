{
  "id": "b412f0b604e4193ab2ec83b9e2d3d650",
  "name": "Muzzle Flash",
  "nodeJson": {
    "id": "f351cc55-c0f7-456d-b695-0508ae1efc99",
    "name": "Muzzle Flash",
    "type": "node",
    "position": [2, 1, 0],
    "rotation": [0, 0, 0],
    "scale": [1, 1, 1],
    "children": [
      {
        "id": "16ffd73e-1739-4c35-b999-d353fd2be97a",
        "name": "Flash",
        "type": "light",
        "position": [0, 0, 0],
        "rotation": [0, 0, 0],
        "scale": [1, 1, 1],
        "children": [],
        "variables": {},
        "spawnOnStart": true,
        "lightType": "point",
        "light": {
          "unit": "photometric",
          "color": [1, 0.72, 0.35],
          "intensity": 2500,
          "range": 4,
          "sourceRadius": 0.05,
          "legacyFalloff": false
        },
        "castShadows": false,
        "bake": true
      },
      {
        "id": "b12650d7-f025-449c-9da1-8643f56e440b",
        "name": "Glow",
        "type": "model",
        "position": [0, 0, 0],
        "rotation": [0, 0, 0],
        "scale": [0.05999999865889549, 0.05999999865889549, 0.05999999865889549],
        "children": [],
        "variables": {
          "__materialId": {
            "type": "string",
            "value": "cd80743e29896add24663a5148bb9520",
            "access": "public"
          }
        },
        "spawnOnStart": true,
        "model": {
          "geometry": {
            "$geo": {
              "positions": {
                "h": "5e2148ed05ced6c9570ce6b52056da65bee2b353e9c389d379454de1d083a318",
                "l": 13068
              },
              "normals": {
                "h": "5e2148ed05ced6c9570ce6b52056da65bee2b353e9c389d379454de1d083a318",
                "l": 13068
              },
              "tangents": {
                "h": "32eb18c03e77305d86e895478d233a5eefbda5cadb78ef2e6c45bb49a9faf5de",
                "l": 13068
              },
              "bitangents": {
                "h": "024f4b9c823b6e286b36fca9d74741dc0368bfb4c920cc4aa287c774895af139",
                "l": 13068
              },
              "texCoords": {
                "h": "ec2f1af7ecabfe8a87e78173b83537606ac9b4ed36ef4c2b95a0b34b9a452fee",
                "l": 8712
              },
              "indices": {
                "h": "6e3a827aa2de6dfe6ae53ab93a1ca8ac17040c862f68610e227c170b20b99a01",
                "l": 12288,
                "bits": 16
              },
              "typed": true
            }
          },
          "material": {
            "type": "pbr",
            "baseColor": [1, 0.8, 0.4],
            "metallic": 0,
            "roughness": 1,
            "reflectance": 0.5,
            "factorsScaleMaps": true,
            "opacity": 1,
            "alphaCutoff": 0,
            "emissiveFactor": [1, 0.7, 0.3],
            "emissiveIntensity": 0.06,
            "displacementScale": 0.05,
            "depthSpace": "world",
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
    "variables": {
      "__scriptId": {
        "type": "string",
        "value": "273a275951b3791012467387ee90d9be",
        "access": "public"
      }
    },
    "spawnOnStart": true,
    "scriptVars": {
      "seconds": 0.05
    }
  },
  "textureIds": [],
  "scripts": {
    "f351cc55-c0f7-456d-b695-0508ae1efc99": "import { Node } from 'cleo'\nimport { attribute } from 'cleo/decorators'\n\n/** Takes itself away after a while: a muzzle flash, a spark, a hole in a wall. */\nexport default class LifetimeNode extends Node {\n  /** Seconds it lasts. */\n  @attribute seconds = 0.1\n\n  onStart() { this.after(this.seconds, () => this.despawn()) }\n}\n"
  },
  "prefab": {
    "id": "cleo.shooter-core",
    "name": "Shooter Core",
    "version": "1.0.0",
    "key": "b412f0b604e4193ab2ec83b9e2d3d650",
    "path": "/Prefabs/Shooter Core/Effects/Muzzle Flash.tpl",
    "hash": "73491927",
    "installed": "73491927",
    "sourceId": "cleo-prefabs"
  }
}
