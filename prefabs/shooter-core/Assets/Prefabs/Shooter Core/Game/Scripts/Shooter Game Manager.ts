import { Events, Node, PlayerSpawnNode } from 'cleo'
import { attribute, onEvent } from 'cleo/decorators'

/**
 * A shooter's rules: a player whose Health runs out is made again at the Player Spawn after a while, and what the
 * players knock down is counted and announced on the game channel (`shooter:Score`). Drag it into a scene once.
 */
export default class ShooterGameManagerNode extends Node {
  /** Seconds before a dead player is made again. */
  @attribute respawnDelay = 3
  /** The group a player is in. */
  @attribute playerGroup = 'player'

  private _managerScore = 0

  onStart() { Events.emit('shooter:Score', this._managerScore) }

  @onEvent('Died')
  died() {
    const health = Events.current?.target as Node | undefined
    if (!health) return
    let player: Node | null = health
    while (player && !player.isInGroup(this.playerGroup)) player = player.parent
    if (!player) return
    this.after(this.respawnDelay, () => {
      const spawn = this.spawnOf(player!)
      player!.despawn()
      spawn?.spawnPlayer()
    })
  }

  @onEvent('shooter:Down')
  knockedDown() {
    this._managerScore++
    Events.emit('shooter:Score', this._managerScore)
  }

  /** The Player Spawn that made `player`, else the scene's first. */
  private spawnOf(player: Node): PlayerSpawnNode | null {
    const spawns: PlayerSpawnNode[] = []
    const walk = (n: Node) => { if (n instanceof PlayerSpawnNode) spawns.push(n); for (const c of n.children) walk(c) }
    if (this.scene) walk(this.scene.root)
    return spawns.find(s => s.player === player) ?? spawns[0] ?? null
  }
}
