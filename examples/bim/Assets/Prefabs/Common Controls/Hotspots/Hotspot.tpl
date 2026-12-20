{
  "id": "77f94b97a06b6db9a277b3912cc943f4",
  "name": "Hotspot",
  "nodeJson": {
    "id": "ea67f4ff22fb0e0643a44e771a3a9dd0",
    "name": "Hotspot",
    "type": "node",
    "position": [0, 3, 0],
    "rotation": [0, 0, 0],
    "scale": [1, 1, 1],
    "children": [
      {
        "id": "7209098ccc163fcf7cd91c52983b6c6d",
        "name": "Marker",
        "type": "uiRoot",
        "position": [0, 0, 0],
        "rotation": [0, 0, 0],
        "scale": [1, 1, 1],
        "children": [
          {
            "id": "ba3a5f5859918ecf9308864e70b0844d",
            "name": "Pin",
            "type": "uiButton",
            "position": [0, 0, 0],
            "rotation": [0, 0, 0],
            "scale": [1, 1, 1],
            "children": [
              {
                "id": "2d0df4104c4a0711ad4df5b218a090d3",
                "name": "Number",
                "type": "uiText",
                "position": [0, 0, 0],
                "rotation": [0, 0, 0],
                "scale": [1, 1, 1],
                "children": [],
                "variables": {},
                "spawnOnStart": true,
                "visible": true,
                "ui": {
                  "anchorMin": [0, 0],
                  "anchorMax": [1, 1],
                  "offsetMin": [0, 0],
                  "offsetMax": [0, 0],
                  "pivot": [0, 0],
                  "rotationDeg": 0,
                  "scale2d": [1, 1],
                  "opacity": 1,
                  "tint": [1, 1, 1, 1],
                  "zOrder": 0,
                  "interactive": false,
                  "clip": false,
                  "sizing": "fixed",
                  "padding": [0, 0, 0, 0],
                  "borderRadius": 0,
                  "borderWidth": 0,
                  "borderColor": [0, 0, 0, 1],
                  "text": "1",
                  "fontSize": 18,
                  "fontFamily": "",
                  "fontWeight": 700,
                  "align": "center",
                  "vAlign": "middle",
                  "wrap": true,
                  "lineHeight": 1.2
                }
              }
            ],
            "variables": {},
            "spawnOnStart": true,
            "visible": true,
            "ui": {
              "anchorMin": [0, 0],
              "anchorMax": [1, 1],
              "offsetMin": [0, 0],
              "offsetMax": [0, 0],
              "pivot": [0, 0],
              "rotationDeg": 0,
              "scale2d": [1, 1],
              "opacity": 1,
              "tint": [0.16, 0.5, 1, 1],
              "zOrder": 0,
              "interactive": true,
              "clip": false,
              "sizing": "fixed",
              "padding": [0, 0, 0, 0],
              "borderRadius": 20,
              "borderWidth": 0,
              "borderColor": [0, 0, 0, 1],
              "label": "",
              "disabled": false,
              "hoverTint": [1, 1, 1, 0.15],
              "pressedTint": [0, 0, 0, 0.2],
              "disabledTint": [0.5, 0.5, 0.5, 0.4]
            }
          }
        ],
        "variables": {},
        "spawnOnStart": true,
        "visible": true,
        "ui": {
          "anchorMin": [0.5, 0.5],
          "anchorMax": [0.5, 0.5],
          "offsetMin": [-20, -20],
          "offsetMax": [20, 20],
          "pivot": [0.5, 0.5],
          "rotationDeg": 0,
          "scale2d": [1, 1],
          "opacity": 1,
          "tint": [1, 1, 1, 1],
          "zOrder": 0,
          "interactive": false,
          "clip": false,
          "sizing": "fixed",
          "padding": [0, 0, 0, 0],
          "borderRadius": 0,
          "borderWidth": 0,
          "borderColor": [0, 0, 0, 1],
          "space": "world",
          "referenceResolution": [40, 40],
          "scaleMode": "constantPixel",
          "matchWidthOrHeight": 0.5,
          "referenceDpr": 1,
          "uiTargetId": null,
          "referenceDistance": 8,
          "minScale": 0.6,
          "maxScale": 1.4,
          "billboard": true,
          "clampToScreen": false,
          "hideBehindCamera": true,
          "depthComposite": true
        }
      }
    ],
    "variables": {
      "__scriptId": {
        "type": "string",
        "value": "5eb784db658fd9891def0e8959fe0cb0",
        "access": "public"
      }
    },
    "spawnOnStart": true,
    "scriptVars": {
      "title": "Hotspot",
      "text": "",
      "order": 0,
      "view": null,
      "viewDistance": 4,
      "seconds": 1
    }
  },
  "textureIds": [],
  "scripts": {
    "ea67f4ff22fb0e0643a44e771a3a9dd0": "import { Events, Node, UITextNode } from 'cleo'\nimport { attribute, child, eventListener } from 'cleo/decorators'\nimport type ViewpointNode from '@/Prefabs/Common Controls/Viewpoints/Scripts/Viewpoint'\n\ntype V3 = [number, number, number]\n\n/** The group every hotspot joins, so a Hotspot Card can step through them. */\nexport const HOTSPOT_GROUP = 'hotspot'\n/** Sent when a hotspot is opened, with the hotspot. A Hotspot Card shows it. */\nexport const HOTSPOT_OPEN = 'hotspot:Open'\n\n/**\n * A numbered pin on a point of the model: a feature of a product, a room of a building, a part of a machine. Its pin\n * floats over the point and hides behind what is in front of it; a click opens its card (a Hotspot Card shows the\n * title and the text) and flies the view to look at it. Give it a Viewpoint (`view`) to choose that view; without one\n * the view turns to it from where it is, coming within `viewDistance`.\n */\nexport default class HotspotNode extends Node {\n  /** Its title on the card. */\n  @attribute title = 'Hotspot'\n  /** What the card says about it. */\n  @attribute({ multiline: true }) text = ''\n  /** Its place in the tour, lowest first; it is also the number on its pin. 0: numbered by the scene's order. */\n  @attribute order = 0\n  /** The view it opens with: a Viewpoint in the scene. None: the view turns to it from where it is. */\n  @attribute view?: ViewpointNode = null\n  /** How close the view comes when it has no Viewpoint of its own, in metres. */\n  @attribute({ min: 0.2 }) viewDistance = 4\n  /** Seconds the flight to it takes. */\n  @attribute({ min: 0, max: 10, step: 0.1 }) seconds = 1\n\n  @child('Number', UITextNode) private numberText: UITextNode | null = null\n\n  onStart() {\n    this.addToGroup(HOTSPOT_GROUP)\n  }\n\n  /** Put `n` on its pin. */\n  setNumber(n: number): void {\n    if (this.numberText && this.numberText.text !== String(n)) this.numberText.text = String(n)\n  }\n\n  /** Open it: its card shows, the view flies to it. */\n  open(): void {\n    Events.emit(HOTSPOT_OPEN, this)\n  }\n\n  /** Where the view looks from and at, to show it: its Viewpoint's, else from the camera's side within `viewDistance`. */\n  viewOf(cameraEye: readonly number[]): { eye: V3; target: V3 } {\n    const view = this.view\n    if (view && typeof view.eye === 'function') return { eye: view.eye(), target: view.target() }\n    const p = this.worldPosition\n    const target: V3 = [p[0], p[1], p[2]]\n    let d: V3 = [cameraEye[0] - p[0], cameraEye[1] - p[1], cameraEye[2] - p[2]]\n    const len = Math.hypot(d[0], d[1], d[2])\n    d = len > 1e-4 ? [d[0] / len, d[1] / len, d[2] / len] : [0, 0.5, -1]\n    return { eye: [p[0] + d[0] * this.viewDistance, p[1] + d[1] * this.viewDistance, p[2] + d[2] * this.viewDistance], target }\n  }\n\n  @eventListener('ui:Pressed', { where: { name: 'Pin' } }) private _hotspotPressed() { this.open() }\n}\n"
  },
  "prefab": {
    "id": "cleo.common-controls",
    "name": "Common Controls",
    "version": "1.0.0",
    "key": "77f94b97a06b6db9a277b3912cc943f4",
    "path": "/Prefabs/Common Controls/Hotspots/Hotspot.tpl",
    "hash": "f4269985",
    "installed": "f4269985"
  }
}
