{
  "id": "2986c9d9aaf0aac0056877df2a9d9169",
  "name": "Viewpoint",
  "nodeJson": {
    "id": "9075868687844dc218f12c33b2381bd9",
    "name": "Viewpoint",
    "type": "camera",
    "position": [6, 4, -6],
    "rotation": [25, -45, 0],
    "scale": [1, 1, 1],
    "children": [],
    "variables": {
      "__scriptId": {
        "type": "string",
        "value": "b4bc98217d812c5546136dd50c5e42c6",
        "access": "public"
      }
    },
    "spawnOnStart": true,
    "camera": {
      "type": "perspective",
      "fov": 60,
      "near": 0.1,
      "far": 100,
      "left": -1,
      "right": 1,
      "bottom": -1,
      "top": 1
    },
    "active": false,
    "screenMaterials": [],
    "scriptVars": {
      "label": "",
      "order": 0,
      "seconds": 1.2,
      "focusDistance": 6
    }
  },
  "textureIds": [],
  "scripts": {
    "9075868687844dc218f12c33b2381bd9": "import { CameraNode } from 'cleo'\nimport { attribute } from 'cleo/decorators'\nimport { ViewerEvents } from '@/Prefabs/Viewer Core/Core/Scripts/Viewer Events'\n\ntype V3 = [number, number, number]\n\n/** The group every viewpoint joins, so a bar can list them. */\nexport const VIEWPOINT_GROUP = 'viewpoint'\n\n/**\n * A saved view: a camera placed where the view should be, looking where it should look. It is never looked through\n * itself (it stays inactive); a viewer camera flies to it, and then turns about the point `focusDistance` ahead of\n * it. Place it in Studio as any camera: its frustum shows what it will frame.\n */\nexport default class ViewpointNode extends CameraNode {\n  /** The name its button shows. Empty: the node's name. */\n  @attribute label = ''\n  /** Its place among the viewpoints in a bar, lowest first. Equal ones keep the scene's order. */\n  @attribute order = 0\n  /** Seconds the flight to it takes. */\n  @attribute({ min: 0, max: 10, step: 0.1 }) seconds = 1.2\n  /** How far ahead of it lies the point a camera turns about once there, in metres. */\n  @attribute({ min: 0.1 }) focusDistance = 6\n\n  onStart() {\n    // Never the camera the view is looked through: viewer cameras fly to it instead.\n    this.active = false\n    this.addToGroup(VIEWPOINT_GROUP)\n  }\n\n  /** The name its button shows. */\n  get viewLabel(): string { return this.label || this.name }\n\n  /** Where it stands. */\n  eye(): V3 {\n    const p = this.worldPosition\n    return [p[0], p[1], p[2]]\n  }\n\n  /** The point it looks at, `focusDistance` ahead. */\n  target(): V3 {\n    const p = this.worldPosition\n    const f = this.worldForward\n    return [p[0] + f[0] * this.focusDistance, p[1] + f[1] * this.focusDistance, p[2] + f[2] * this.focusDistance]\n  }\n\n  /** Fly the live viewer camera here. */\n  go(): void {\n    ViewerEvents.flyTo(this.eye(), this.target(), this.seconds)\n  }\n}\n"
  },
  "prefab": {
    "id": "cleo.viewer-core",
    "name": "Viewer Core",
    "version": "1.0.0",
    "key": "2986c9d9aaf0aac0056877df2a9d9169",
    "path": "/Prefabs/Viewer Core/Views/Viewpoint.tpl",
    "hash": "59cb460c",
    "installed": "59cb460c",
    "sourceId": "cleo-prefabs"
  }
}
