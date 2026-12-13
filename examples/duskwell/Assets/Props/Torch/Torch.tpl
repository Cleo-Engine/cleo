{
  "id": "febad1653e5c2322698e3f829b4438fb",
  "name": "Torch",
  "nodeJson": {
    "id": "9548e14ea573f1d250588229b0ff1281",
    "name": "Torch",
    "type": "animatedSprite",
    "position": [70.5, 14, 0],
    "rotation": [0, 0, 0],
    "scale": [1, 1, 1],
    "children": [
      {
        "id": "d3453bb3ec85ac6e0284fbdd67394570",
        "name": "Light",
        "type": "light",
        "position": [0, 1.5, 2],
        "rotation": [0, 0, 0],
        "scale": [1, 1, 1],
        "children": [],
        "variables": {},
        "spawnOnStart": true,
        "lightType": "point",
        "light": {
          "unit": "photometric",
          "color": [1, 0.5167299509048462, 0],
          "intensity": 1000,
          "range": 10,
          "sourceRadius": 0.1,
          "legacyFalloff": false
        },
        "castShadows": true,
        "bake": true
      }
    ],
    "variables": {
      "__exposed": {
        "type": "string",
        "value": "[\"sprite.flipX\",\"sprite.flipY\"]",
        "access": "private"
      }
    },
    "spawnOnStart": true,
    "sprite": {
      "constraints": "free",
      "tilesetId": "b91546500b8102dc9f0aa7d4dff11884",
      "tileset": {
        "id": "b91546500b8102dc9f0aa7d4dff11884",
        "textureId": "torch.png",
        "imageWidth": 64,
        "imageHeight": 32,
        "tileWidth": 16,
        "tileHeight": 32,
        "margin": 0,
        "spacing": 0,
        "columns": 4,
        "rows": 1,
        "overdrive": 2.6,
        "pixelsPerUnit": 16,
        "tiles": {
          "0": {
            "animation": {
              "frames": [0, 1, 2, 3],
              "fps": 8
            }
          }
        },
        "terrains": [],
        "variantSets": []
      },
      "tileIndex": 0,
      "tint": [1, 1, 1],
      "opacity": 1,
      "transparent": true,
      "side": "double",
      "wireframe": false,
      "sortingOrder": -1,
      "pivot": [0.5, 0]
    },
    "animation": {
      "frames": [],
      "frameSource": "tile",
      "fps": 8,
      "loop": true,
      "randomStart": true
    }
  },
  "textureIds": [],
  "scripts": {}
}
