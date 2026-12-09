import { Glyph as S } from './iconBase';

/**
 * Glyphs for the Primitive and Complex geometry catalogs.
 * Every shape is drawn rather than imported: `AddItem.icon` is a component, so a new geometry costs no
 * binary asset and the glyph tints with its cell's text colour.
 * Solids are a silhouette plus the visible half of the near-side ellipse; the structural shapes use the
 * same loose isometric so both categories read as one family.
 */

// ---------------------------------------------------------------------------------------------------
// Primitive geometries
// ---------------------------------------------------------------------------------------------------

/** Isometric box: a top face plus the two visible side faces. */
export const CubeIcon = () => (
  <S><path d="M12 3 20.5 7.5 12 12 3.5 7.5 12 3Z" /><path d="M3.5 7.5v9L12 21v-9" /><path d="M20.5 7.5v9L12 21" /></S>
);
/** Circle with an equator ellipse, so it reads as a sphere rather than a disc. */
export const SphereIcon = () => (
  <S><circle cx="12" cy="12" r="8.5" /><ellipse cx="12" cy="12" rx="8.5" ry="3.4" /></S>
);
/** Straight walls closed by a full ellipse on top and the near half of one below. */
export const CylinderIcon = () => (
  <S><ellipse cx="12" cy="6.5" rx="7" ry="3" /><path d="M5 6.5v11M19 6.5v11" /><path d="M5 17.5a7 3 0 0 0 14 0" /></S>
);
/** Rounded tube: straight walls with a full cap ellipse on top and a hemisphere below. */
export const CapsuleIcon = () => (
  <S><path d="M7.5 8.5a4.5 4.5 0 0 1 9 0v7a4.5 4.5 0 0 1-9 0z" /><path d="M7.5 8.5a4.5 2.2 0 0 0 9 0" /></S>
);
/** Triangle silhouette closed by the base ellipse. */
export const ConeIcon = () => (
  <S><path d="M12 3.5 19 17.5" /><path d="M12 3.5 5 17.5" /><ellipse cx="12" cy="17.5" rx="7" ry="3" /></S>
);
/** A ring in perspective. The hole is half the outer width; a smaller inner ellipse reads as an eye. */
export const TorusIcon = () => (
  <S><ellipse cx="12" cy="12" rx="9.5" ry="6" /><ellipse cx="12" cy="12" rx="4.8" ry="2.8" /></S>
);
/** Square base in perspective with the front edges rising to the apex. */
export const PyramidIcon = () => (
  <S><path d="M12 3.5 21 17.5 12 20.5 3 17.5z" /><path d="M12 3.5 12 20.5" opacity="0.55" /></S>
);
/** A flat rectangle with its triangulation shown, which also tells it apart from the UI Panel glyph. */
export const QuadIcon = () => (
  <S><rect x="4.5" y="4.5" width="15" height="15" rx="1" /><path d="M4.5 19.5 19.5 4.5" opacity="0.5" /></S>
);
export const CircleIcon = () => (
  <S><circle cx="12" cy="12" r="8" /></S>
);
export const TriangleIcon = () => (
  <S><path d="M12 4.5 20 18.5H4z" /></S>
);
/** Two concentric circles: a flat disc with a hole. */
export const RingIcon = () => (
  <S><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4" /></S>
);
/** The cube's silhouette with its corners rounded off, and its three near edges. */
export const RoundedCubeIcon = () => (
  <S>
    <path d="M10.6 3.7q1.4-.7 2.8 0l6.4 3.4q.7.4.7 1.2v7.4q0 .8-.7 1.2l-6.4 3.4q-1.4.7-2.8 0l-6.4-3.4q-.7-.4-.7-1.2V8.3q0-.8.7-1.2Z" />
    <path d="M4.2 7.9 12 12l7.8-4.1M12 12v8.6" opacity="0.55" />
  </S>
);
/** A sphere outline faceted by the triangles that make it. */
export const GeodesicSphereIcon = () => (
  <S>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 3.5 7.5 9.5h9ZM7.5 9.5 4.5 15.5h15l-3-6M7.5 9.5 12 16.5l4.5-7M12 16.5v4" opacity="0.55" />
  </S>
);
/** A dome on the full ellipse of its flat base. */
export const HemisphereIcon = () => (
  <S><path d="M3.5 15a8.5 8.5 0 0 1 17 0" /><ellipse cx="12" cy="15" rx="8.5" ry="3" /></S>
);
/** A cone cut short: a small top ellipse, slanted walls, the near half of the base. */
export const FrustumIcon = () => (
  <S><ellipse cx="12" cy="6.5" rx="4" ry="1.8" /><path d="M8 6.5 4.5 17.5M16 6.5l3.5 11" /><path d="M4.5 17.5a7.5 3 0 0 0 15 0" /></S>
);
/** An upright prism on a triangle: its top face, the two near walls and the hidden back edge. */
export const TriangularPrismIcon = () => (
  <S><path d="M12 3 19.5 6.5 5 8Z" /><path d="M5 8v10.5l14.5-1.5V6.5" /><path d="M12 3v11l-7 4.5M12 14l7.5 3" opacity="0.55" /></S>
);
/** An upright prism on a hexagon: the top face and the four visible wall edges. */
export const HexagonalPrismIcon = () => (
  <S><path d="M4 6 8 3h8l4 3-4 3H8Z" /><path d="M4 6v11l4 3h8l4-3V6M8 9v11M16 9v11" /></S>
);
/** Four triangles: the apex, two front faces and the hidden base edge. */
export const TetrahedronIcon = () => (
  <S><path d="M12 3 20.5 16.5 13 21 3.5 16.5Z" /><path d="M12 3 13 21" /><path d="M3.5 16.5h17" opacity="0.55" /></S>
);
/** Two pyramids base to base: a diamond with its near edges and the hidden back of its girdle. */
export const OctahedronIcon = () => (
  <S>
    <path d="M12 2.5 20.5 12 12 21.5 3.5 12Z" /><path d="M12 2.5 10 14.5 12 21.5M3.5 12l6.5 2.5 10.5-2.5" />
    <path d="M3.5 12 14 9.5l6.5 2.5M12 2.5l2 7-2 12" opacity="0.4" />
  </S>
);
/** A pentagon face in the middle of the ten-sided outline, joined to it. */
export const DodecahedronIcon = () => (
  <S>
    <path d="M12 2.8 17.6 4.6 21 9.4v5.2l-3.4 4.8-5.6 1.8-5.6-1.8L3 14.6V9.4l3.4-4.8Z" />
    <path d="M12 7.5 16.3 10.6 14.6 15.6H9.4L7.7 10.6Z" />
    <path d="M12 2.8v4.7M16.3 10.6 21 9.4M14.6 15.6l3 3.8M9.4 15.6l-3 3.8M7.7 10.6 3 9.4" opacity="0.55" />
  </S>
);
/** A hexagonal outline round a central triangle, fanned out to it. */
export const IcosahedronIcon = () => (
  <S>
    <path d="M12 2.5 20.5 7.25v9.5L12 21.5l-8.5-4.75v-9.5Z" /><path d="M7 15.5h10L12 7.5Z" />
    <path d="M12 2.5v5M3.5 7.25 12 7.5l8.5-.25M3.5 7.25 7 15.5l-3.5 1.25M20.5 7.25 17 15.5l3.5 1.25M7 15.5l5 6 5-6" opacity="0.55" />
  </S>
);

// ---------------------------------------------------------------------------------------------------
// Complex geometries
// ---------------------------------------------------------------------------------------------------

/** Wedge seen from the side, with the depth edge behind it. */
export const RampIcon = () => (
  <S><path d="M3.5 18.5 18 18.5 18 6.5Z" /><path d="M18 6.5 20.5 8.5 20.5 20.5 6 20.5" opacity="0.55" /></S>
);
/** The stepped profile, the shape the factory actually extrudes. */
export const StairsIcon = () => (
  <S><path d="M3.5 20.5V17h4.5v-3.5h4.5V10h4.5V6.5h3.5" /><path d="M3.5 20.5h17" opacity="0.55" /></S>
);
/** Treads fanning out around a centre post. */
export const SpiralStairsIcon = () => (
  <S><path d="M12 3.5v17" opacity="0.55" /><path d="M12 6h7M12 10h6.5M12 14H5.5M12 18H5" /><ellipse cx="12" cy="20.5" rx="7" ry="2" opacity="0.55" /></S>
);
/** Two piers carrying a semicircular vault. */
export const ArchIcon = () => (
  <S><path d="M4 20.5v-7a8 8 0 0 1 16 0v7" /><path d="M8 20.5v-7a4 4 0 0 1 8 0v7" /></S>
);
/** Pipe: an annular mouth on top of straight walls. */
export const TubeIcon = () => (
  <S><ellipse cx="12" cy="7" rx="7.5" ry="3.2" /><ellipse cx="12" cy="7" rx="3.6" ry="1.5" /><path d="M4.5 7v10M19.5 7v10" /><path d="M4.5 17a7.5 3.2 0 0 0 15 0" /></S>
);
/** Open-top shell seen from just above the rim: outer rim, inner rim a wall-thickness inside it, and the
 *  walls dropping away. Without the inner rim this is a cube. */
export const HollowBoxIcon = () => (
  <S><path d="M12 2.5 21 7 12 11.5 3 7Z" /><path d="M12 5 17 7.5 12 10 7 7.5Z" opacity="0.5" /><path d="M3 7v9l9 4.5 9-4.5V7" /></S>
);
/** Corner piece: a square base rising to one corner. */
export const CornerRampIcon = () => (
  <S><path d="M3.5 18.5 20.5 18.5 20.5 5.5Z" /><path d="M20.5 5.5 20.5 18.5" opacity="0.55" /><path d="M3.5 18.5 20.5 5.5" opacity="0.55" /></S>
);
/** Side profile: the back wall, the deck, and the curve sweeping down to the floor. */
export const QuarterPipeIcon = () => (
  <S><path d="M4 4.5v14h16.5" /><path d="M4 4.5h3.5a13 14 0 0 0 13 14" /></S>
);
/** A wall with a door cut through it down to the floor. */
export const DoorwayIcon = () => (
  <S><path d="M3.5 20.5V4.5h17v16" /><path d="M9 20.5v-10h6v10" /><path d="M2.5 20.5h19" opacity="0.55" /></S>
);
/** A wall with a window through it, its frame crossed. */
export const WindowWallIcon = () => (
  <S><rect x="3.5" y="4.5" width="17" height="16" rx="0.5" /><rect x="8.5" y="9" width="7" height="6" /><path d="M12 9v6M8.5 12h7" opacity="0.55" /></S>
);
/** Plan view: a quarter of a ring, the wall's thickness between two arcs. */
export const CurvedWallIcon = () => (
  <S><path d="M4 4a16 16 0 0 1 16 16h-4A12 12 0 0 0 4 8Z" /></S>
);
/** Plinth, fluted shaft and capital. */
export const ColumnIcon = () => (
  <S><path d="M5.5 3.5h13v3h-13zM5.5 17.5h13v3h-13z" /><path d="M8.5 6.5v11M15.5 6.5v11" /><path d="M11 7v10M13 7v10" opacity="0.45" /></S>
);
/** An elbow: a thick quarter arc, with its centreline. */
export const PipeBendIcon = () => (
  <S><path d="M4 6a14 14 0 0 1 14 14h-8A6 6 0 0 0 4 14Z" /><path d="M4 10a10 10 0 0 1 10 10" opacity="0.5" /></S>
);
/** Two rails and their rungs. */
export const LadderIcon = () => (
  <S><path d="M7 3v18M17 3v18" /><path d="M7 6.5h10M7 10.5h10M7 14.5h10M7 18.5h10" /></S>
);
/** Posts under a top rail, a thinner rail between them. */
export const RailingIcon = () => (
  <S><path d="M3 6.5h18" /><path d="M5 6.5v13M12 6.5v13M19 6.5v13" /><path d="M5 13h14" opacity="0.6" /></S>
);
/** A coil seen side on: the near strands rising across, the far ones faint. */
export const SpringIcon = () => (
  <S><path d="M6 6.5 18 4M6 11l12-2.5M6 15.5 18 13M6 20l12-2.5" /><path d="M18 4 6 11M18 8.5 6 15.5M18 13 6 20" opacity="0.45" /></S>
);
/** A trefoil: one line looping through itself three times. */
export const TorusKnotIcon = () => (
  <S>
    <path d="M12 3.5c2.5 0 4 2.6 2.6 5.4L9.2 18.3c-1.5 2.6-5.2 2.4-5.9-.4-.6-2.4 1.4-4.4 4-4.4h9.4c2.6 0 4.6 2 4 4.4-.7 2.8-4.4 3-5.9.4L9.4 8.9C8 6.1 9.5 3.5 12 3.5Z" />
  </S>
);
/** Eight teeth round an axle hole. */
export const GearIcon = () => (
  <S>
    <path d="M10.4 5.4 11.3 2.5 12.7 2.5 13.6 5.4 15.6 6.2 18.2 4.8 19.2 5.8 17.8 8.4 18.6 10.4 21.5 11.3 21.5 12.7 18.6 13.6 17.8 15.6 19.2 18.2 18.2 19.2 15.6 17.8 13.6 18.6 12.7 21.5 11.3 21.5 10.4 18.6 8.4 17.8 5.8 19.2 4.8 18.2 6.2 15.6 5.4 13.6 2.5 12.7 2.5 11.3 5.4 10.4 6.2 8.4 4.8 5.8 5.8 4.8 8.4 6.2Z" />
    <circle cx="12" cy="12" r="2.8" />
  </S>
);
/** Five points, one up. */
export const StarIcon = () => (
  <S><path d="M12 3.1 14.4 9.4 21 9.7 15.8 13.8 17.6 20.3 12 16.6 6.4 20.3 8.2 13.8 3 9.7 9.6 9.4Z" /></S>
);
