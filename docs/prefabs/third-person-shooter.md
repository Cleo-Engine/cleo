# Third Person Shooter

[Third Person](third-person.md) with a gun: hold **Aim** and the camera moves in over the shoulder, the mannequin
turns to face where you aim and raises its pistol, and its shots go where the crosshair is. Drag **Third Person
Shooter** from the [Prefabs](../studio/prefabs.md) tab onto a level. If the scene has a Start Point already (from
Third Person, say), Studio asks before pointing it at the shooter.

It builds on [Third Person](third-person.md) and [Shooter Core](shooter-core.md), which come with it. Its files are
in `/Prefabs/Third Person Shooter`.

Its own files are under CC0. The walking and jogging clips it blends come with Third Person, and are motion capture
under CC BY 4.0: a published application credits them for you (see [Third Person](third-person.md)).

## Controls

Everything [Third Person](third-person.md#controls) has, and [Shooter Core](shooter-core.md#controls)'s Fire, Aim
and Reload.

## The player

**TPS Player** is a variant of Third Person's TP Player: everything that player is, plus

```
TPS Player             (a variant of TP Player)
└── Character
    ├── Mannequin      runs the Mannequin Shooter Animator
    ├── Camera Rig     Third Person Aim script: over the shoulder while Aim is held
    ├── Weapons        Weapon Holder (Shooter Core) on the right hand, holding the Pistol
    ├── Health         Health (Gameplay Core), 100 hit points
    └── Shooter HUD    crosshair, ammunition, health and the count of what it knocked down
```

An update of Third Person reaches it, since it is a variant.

A shot starts at the camera and goes through the crosshair, so it lands where you aim even with the gun off to the
side. While aiming, the view narrows to the Weapon Holder's **Aim FOV**, and each shot kicks it up by the weapon's
**Recoil**.

**Third Person Aim**, on the Camera Rig, sets the two framings:

| Attribute | What it does |
|---|---|
| **Hip Distance**, **Aim Distance** | How far behind the camera sits, not aiming and aiming. |
| **Hip Shoulder**, **Aim Shoulder** | How far to the side. Negative is to the right. |
| **Aim Walk Speed** | How fast the mannequin moves while aiming: 1.2 m/s, the pace its stepping clips were captured at. |
| **Ease Time** | Seconds the camera takes to move between the two. |

**Mannequin Shooter Animator** is Third Person's animator with an **Upper Body** layer: a bone mask of the spine,
head and arms that holds the pistol, and raises it to aim while the `aiming` parameter is on (Third Person Aim sets
it). The legs keep playing Third Person's states underneath, and while aiming, its **Aim Move** state.

Aiming, the mannequin faces the camera's way and steps whichever way it moves: **Aim Move**
(`/Prefabs/Third Person Shooter/Aim Move.blendspace`) blends Third Person's walk and jog forward, backward and to
either side by the Character's speed along its facing (`forward`, the body's `forwardSpeed`) and across it (`left`,
its `lateralSpeed`, positive to the left). Each clip sits at the speed and direction its feet move, so a step in
between blends the two nearest and the feet keep to the ground. The sideways and backward clips were captured
slower than the forward ones, which is why aiming moves at 1.2 m/s. Third Person's
[foot locking](third-person.md#feet-on-the-ground) holds each planted foot while the blend steps over it.

## Something to shoot

As for [First Person Shooter](first-person-shooter.md#something-to-shoot): **Target Dummy** and **Shooter Game
Manager**, from the details pane.

## Making it your own

- **A rifle**: Shooter Core's Rifle is ready, but the free clips hold only a pistol. Add a rifle pose (or clips) to
  the Upper Body layer, then a copy of the Rifle under **Weapons**; Switch Weapon cycles them.
- **Another framing**: change Third Person Aim's attributes, or the Camera Rig's own (its pitch limits, collision).

## See also

- [Third Person](third-person.md), [Shooter Core](shooter-core.md), [First Person Shooter](first-person-shooter.md)
