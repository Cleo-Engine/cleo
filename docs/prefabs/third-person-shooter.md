# Third Person Shooter

[Third Person](third-person.md) with guns: hold **Aim** and the camera moves over the shoulder, the mannequin faces
where you aim and raises its weapon, and its shots go where the crosshair is. Drag **Third Person Shooter** from the
[Prefabs](../studio/prefabs.md) tab onto a level.

It builds on [Third Person](third-person.md) and [Shooter Core](shooter-core.md), which come with it. Its files are
in `/Prefabs/Third Person Shooter`.

## Controls

Everything [Third Person](third-person.md#controls) has, and [Shooter Core](shooter-core.md#controls)'s Fire, Aim,
Reload and Switch Weapon.

## The player

**TPS Player** is a variant of Third Person's TP Player: everything that player is, plus

```
TPS Player             (a variant of TP Player)
└── Character          Shooter tuning; faces the aim while Aim is held
    ├── Mannequin      its animator gains an upper-body Aim layer (a bone mask of the spine and arms)
    │   └── Weapons    Weapon Holder: the Rifle and the Pistol, on the right hand
    ├── Camera Rig     over the shoulder while Aim is held
    ├── Health         Health (Gameplay Core), 100 hit points
    ├── HUD            the Shooter HUD
    └── Third Person Aim   script: eases the camera between its two framings
```

A shot starts at the camera, through the crosshair, so it goes where you aim even with the gun off to the side; a
wall between the gun and the target still stops it.

**Third Person Aim** sets the two framings:

| Attribute | What it does |
|---|---|
| **Arm Length**, **Aim Arm Length** | How far behind the camera sits, not aiming and aiming. |
| **Shoulder**, **Aim Shoulder** | How far to the side. |
| **Aim FOV** | The field of view while aiming. |
| **Ease Time** | Seconds the camera takes to move between the two. |

## Something to shoot

As for [First Person Shooter](first-person-shooter.md#something-to-shoot): **Target Dummy** and **Shooter Game
Manager**, from the details pane.

## See also

- [Third Person](third-person.md), [Shooter Core](shooter-core.md), [First Person Shooter](first-person-shooter.md)
