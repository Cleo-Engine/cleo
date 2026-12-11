# Shooter Core

A kit: the weapons, targets and HUD the shooter prefabs share. [First Person Shooter](first-person-shooter.md) and
[Third Person Shooter](third-person-shooter.md) bring it, so a project with both has one set of weapons. It builds
on [Gameplay Core](gameplay-core.md). Everything is in `/Prefabs/Shooter Core`.

| | |
|---|---|
| **Weapon** | The base class of every gun: fire rate, damage, spread, magazine and reload. Its shots are rays. |
| **Weapon Holder** | The player's side of it: carries the weapons, switches between them, and reads Fire, Aim and Reload. |
| **Rifle**, **Pistol** | The two weapon templates. The Pistol is a variant of the Rifle. |
| **Muzzle Flash**, **Bullet Impact** | What a shot leaves behind, made at the muzzle and where it hits. |
| **Target Dummy** | Something to shoot: it takes hits, falls over and stands up again. |
| **Shooter HUD** | A crosshair, the ammunition, the player's health and how many targets it has knocked down. |
| **Shooter Game Manager** | Respawns the player when it dies and counts what it knocks down. |

## Weapons

A weapon is a node whose script extends `Weapon`, with a model and a **Muzzle** child where its shots start.

| Attribute | What it does |
|---|---|
| **Damage** | Hit points a shot takes from a [Health](gameplay-core.md#health) it hits. |
| **Fire Rate** | Shots a second. |
| **Automatic** | Fire while held; off, one shot a press. |
| **Pellets** | Rays a shot fires (a shotgun fires several). |
| **Spread** | How far a shot may stray from the aim, in degrees; **Aim Spread** while aiming. |
| **Magazine**, **Reserve** | Rounds loaded, and rounds carried to reload from. |
| **Reload Time** | Seconds a reload takes. |
| **Range** | The farthest a shot reaches, in metres. |
| **Impulse** | How hard a shot pushes a body it hits. |
| **Recoil** | How far the view kicks up a shot, in degrees. |
| **Muzzle Flash**, **Impact** | The templates a shot makes (template names). |

A shot finds the nearest thing on its ray. A [Health](gameplay-core.md#health) on what it hits, or on any parent of
that, takes the damage; a body that moves is pushed. Each shot dispatches `Fired` at the weapon, and a change of
rounds `AmmoChanged`, which the HUD reads.

A new kind of gun is a variant of the Rifle with other numbers, and its own model if you like (right-click Rifle ▸
Create Variant). A gun that does something else (a grenade launcher) is a script that extends `Weapon` and
overrides `shoot`.

## Controls

| Action | Keyboard and mouse | Gamepad | What it does |
|---|---|---|---|
| **Fire** | Left mouse | Right trigger | Shoot |
| **Aim** | Right mouse | Left trigger | Aim down the sights, or over the shoulder |
| **Reload** | R | Right bumper | Reload the weapon in hand |
| **Switch Weapon** | Q | Y | The next weapon |

Fire is in every project's input map. Aim, Reload and Switch Weapon are added by the install.

## The game manager

Drag **Shooter Game Manager** into a scene once, anywhere. When the player's Health reaches 0, it waits **Respawn
Delay** seconds and makes a new player at the Player Spawn. It counts every Target Dummy and enemy knocked down and
announces the count on the game channel (`game:Score`), which the Shooter HUD shows. Without it, a player that dies
stays down.

## See also

- [First Person Shooter](first-person-shooter.md), [Third Person Shooter](third-person-shooter.md)
- [Gameplay Core](gameplay-core.md), [Physics](../studio/physics.md)
