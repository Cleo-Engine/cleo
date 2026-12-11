# First Person Shooter

[First Person](first-person.md) with guns: a rifle and a pistol in hand, aiming down the sights, recoil, a magazine
to reload and a HUD. Drag **First Person Shooter** from the [Prefabs](../studio/prefabs.md) tab onto a level. If the
scene has a Player Spawn already (from First Person, say), Studio asks before pointing it at the shooter.

It builds on [First Person](first-person.md) and [Shooter Core](shooter-core.md), which come with it. Its files are
in `/Prefabs/First Person Shooter`.

## Controls

Everything [First Person](first-person.md#controls) has, and [Shooter Core](shooter-core.md#controls)'s Fire, Aim,
Reload and Switch Weapon.

## The player

**FPS Player** is a variant of First Person's FP Player: everything that player is, plus

```
FPS Player             (a variant of FP Player)
└── Character
    ├── Head
    │   └── Weapons    Weapon Holder: the Rifle and the Pistol, held in front of the camera
    ├── Health         Health (Gameplay Core), 100 hit points
    └── HUD            the Shooter HUD in place of the dot
```

An update of First Person reaches it, since it is a variant.

While **Aim** is held, the Weapon Holder brings the weapon to the middle of the view and narrows the field of view
(**Aim FOV** on the Weapon Holder). Each shot kicks the view up by the weapon's **Recoil**, and it settles back.

## Something to shoot

The details pane lists two more templates to drag in:

- **Target Dummy** (Shooter Core): drag a few into the level. Shot down, one stands up again after a few seconds.
- **Shooter Game Manager** (Shooter Core): drag it in once to respawn the player when it dies and to count what it
  knocks down (see [The game manager](shooter-core.md#the-game-manager)).

## Making it your own

- A new gun: a variant of Shooter Core's Rifle, then a copy of it under FPS Player's **Weapons** node (see
  [Weapons](shooter-core.md#weapons)).
- Enemies that shoot back: give an enemy a Health and a Weapon, and drive its trigger from its brain
  (see [AI agents](../studio/ai-agents.md)).

## See also

- [First Person](first-person.md), [Shooter Core](shooter-core.md), [Third Person Shooter](third-person-shooter.md)
