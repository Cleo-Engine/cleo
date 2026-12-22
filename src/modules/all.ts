// Every optional feature, installed: what the full engine (src/cleo.ts) runs on -- Studio, Play in window, the
// Creator and the tests. A published application's player never imports this (vite.player.config.ts fails its build if
// it does): it loads only the features the application was built with, through ./loaders.ts.
import { installDefaultFeatures } from "../core/features/registry";
import sequencer from "./sequencer/index";
import ai from "./ai/index";
import ui from "./ui/index";
import landscape from "./landscape/index";
import instancing from "./instancing/index";
import weather from "./weather/index";
import particles from "./particles/index";
import physics2d from "./physics2d/index";
import world2d from "./world2d/index";
import volumetricFog from "./volumetricFog/index";
import gi from "./gi/index";
import volumetricClouds from "./volumetricClouds/index";
import fluids from "./fluids/index";
import decals from "./decals/index";
import cloth from "./cloth/index";
import water from "./water/index";
import vehicles from "./vehicles/index";
import joints from "./joints/index";
import data from "./data/index";
import elements from "./elements/index";
import pointClouds from "./pointClouds/index";
import splats from "./splats/index";
import volumeScans from "./volumeScans/index";
import mapTiles from "./mapTiles/index";
import video from "./video/index";
import ribbons from "./ribbons/index";

/** The feature modules, in a stable order (installDefaultFeatures puts dependencies first). */
export const ALL_FEATURE_MODULES = [sequencer, water, cloth, decals, fluids, volumetricClouds, gi, volumetricFog, world2d, physics2d, particles, weather, instancing, landscape, ui, ai, vehicles, joints, data, elements, pointClouds, splats, volumeScans, mapTiles, video, ribbons];

installDefaultFeatures(ALL_FEATURE_MODULES);
