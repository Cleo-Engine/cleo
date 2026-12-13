{
  "id": "d0a90f7c1e443e0feb635996fae6f60a",
  "name": "Bullet Impact",
  "nodeJson": {
    "id": "e0cf6b69-bf48-4154-bb2e-e2d6d244665e",
    "name": "Bullet Impact",
    "type": "node",
    "position": [3, 1, 0],
    "rotation": [0, 0, 0],
    "scale": [1, 1, 1],
    "children": [
      {
        "id": "be6a3de4-69d6-449e-b2bb-32f766acf373",
        "name": "Spark",
        "type": "model",
        "position": [0, 0, 0],
        "rotation": [0, 0, 0],
        "scale": [0.03999999910593033, 0.03999999910593033, 0.03999999910593033],
        "children": [],
        "variables": {
          "__materialId": {
            "type": "string",
            "value": "807687883852158270e6627659516ac0",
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
            "baseColor": [1, 0.85, 0.5],
            "metallic": 0,
            "roughness": 1,
            "reflectance": 0.5,
            "factorsScaleMaps": true,
            "opacity": 1,
            "alphaCutoff": 0,
            "emissiveFactor": [1, 0.6, 0.2],
            "emissiveIntensity": 0.05,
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
      },
      {
        "id": "a4216ee2-c1d2-4d44-bc34-591bc66e830a",
        "name": "Glint",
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
          "color": [1, 0.75, 0.4],
          "intensity": 600,
          "range": 1.5,
          "sourceRadius": 0.05,
          "legacyFalloff": false
        },
        "castShadows": false,
        "bake": true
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
      "seconds": 0.12
    }
  },
  "textureIds": [],
  "scripts": {
    "e0cf6b69-bf48-4154-bb2e-e2d6d244665e": "import { Node } from 'cleo'\nimport { attribute } from 'cleo/decorators'\n\n/** Takes itself away after a while: a muzzle flash, a spark, a hole in a wall. */\nexport default class LifetimeNode extends Node {\n  /** Seconds it lasts. */\n  @attribute seconds = 0.1\n\n  onStart() { this.after(this.seconds, () => this.despawn()) }\n}\n"
  },
  "prefab": {
    "id": "cleo.shooter-core",
    "name": "Shooter Core",
    "version": "1.0.0",
    "key": "d0a90f7c1e443e0feb635996fae6f60a",
    "path": "/Prefabs/Shooter Core/Effects/Bullet Impact.tpl",
    "hash": "277a5acd",
    "installed": "277a5acd",
    "sourceId": "cleo-prefabs"
  }
}
