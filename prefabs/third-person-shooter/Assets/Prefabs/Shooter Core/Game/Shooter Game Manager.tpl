{
  "id": "2f6e35b0e9f9a3b4e9ace6635c8c4fe3",
  "name": "Shooter Game Manager",
  "nodeJson": {
    "id": "a549f540-5659-4e31-b353-b435d8dbe4af",
    "name": "Shooter Game Manager",
    "type": "node",
    "position": [0, 0, 0],
    "rotation": [0, 0, 0],
    "scale": [1, 1, 1],
    "children": [],
    "variables": {
      "__scriptId": {
        "type": "string",
        "value": "cca34d46e7e1fe11a1d5b86b09707924",
        "access": "public"
      }
    },
    "spawnOnStart": true,
    "scriptVars": {
      "respawnDelay": 3,
      "playerGroup": "player"
    }
  },
  "textureIds": [],
  "scripts": {
    "a549f540-5659-4e31-b353-b435d8dbe4af": "import { Events, Node, PlayerSpawnNode } from 'cleo'\nimport { attribute, onEvent } from 'cleo/decorators'\n\n/**\n * A shooter's rules: a player whose Health runs out is made again at the Player Spawn after a while, and what the\n * players knock down is counted and announced on the game channel (`shooter:Score`). Drag it into a scene once.\n */\nexport default class ShooterGameManagerNode extends Node {\n  /** Seconds before a dead player is made again. */\n  @attribute respawnDelay = 3\n  /** The group a player is in. */\n  @attribute playerGroup = 'player'\n\n  private _managerScore = 0\n\n  onStart() { Events.emit('shooter:Score', this._managerScore) }\n\n  @onEvent('Died')\n  died() {\n    const health = Events.current?.target as Node | undefined\n    if (!health) return\n    let player: Node | null = health\n    while (player && !player.isInGroup(this.playerGroup)) player = player.parent\n    if (!player) return\n    this.after(this.respawnDelay, () => {\n      const spawn = this.spawnOf(player!)\n      player!.despawn()\n      spawn?.spawnPlayer()\n    })\n  }\n\n  @onEvent('shooter:Down')\n  knockedDown() {\n    this._managerScore++\n    Events.emit('shooter:Score', this._managerScore)\n  }\n\n  /** The Player Spawn that made `player`, else the scene's first. */\n  private spawnOf(player: Node): PlayerSpawnNode | null {\n    const spawns: PlayerSpawnNode[] = []\n    const walk = (n: Node) => { if (n instanceof PlayerSpawnNode) spawns.push(n); for (const c of n.children) walk(c) }\n    if (this.scene) walk(this.scene.root)\n    return spawns.find(s => s.player === player) ?? spawns[0] ?? null\n  }\n}\n"
  },
  "prefab": {
    "id": "cleo.shooter-core",
    "name": "Shooter Core",
    "version": "1.0.2",
    "key": "2f6e35b0e9f9a3b4e9ace6635c8c4fe3",
    "path": "/Prefabs/Shooter Core/Game/Shooter Game Manager.tpl",
    "hash": "d26d2a2f",
    "installed": "d26d2a2f",
    "sourceId": "cleo-prefabs"
  }
}
