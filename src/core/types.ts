export type Owner = 0 | 1 | 2;
export type PlayerId = 1 | 2;
export type MatchWinner = 1 | 2 | 'draw' | null;

export interface Planet {
  id: number;
  x: number;
  y: number;
  z?: number;
  owner: Owner;
  ships: number;
  growthRate: number;
}

export interface InterceptEvent {
  x: number;
  y: number;
  z: number;
  destroyed: number;
  survivorOwner: 0 | 1 | 2;
}

export interface Fleet {
  id: number;
  owner: PlayerId;
  ships: number;
  sourceId: number;
  destinationId: number;
  totalTurns: number;
  turnsRemaining: number;
}

export interface Order {
  sourceId: number;
  destinationId: number;
  ships: number;
}

export interface TurnStats {
  p1Ships: number;
  p2Ships: number;
  p1Growth: number;
  p2Growth: number;
  p1Planets: number;
  p2Planets: number;
  neutralPlanets: number;
}

export interface CreateStateOptions {
  maxTurns?: number;
  fleetIntercept?: boolean;
  space3d?: boolean;
}

export interface GameState {
  turn: number;
  maxTurns: number;
  planets: Planet[];
  fleets: Fleet[];
  nextFleetId: number;
  winner: MatchWinner;
  fleetIntercept?: boolean;
  space3d?: boolean;
  interceptEvents?: InterceptEvent[];
}

export interface TurnSnapshot {
  turn: number;
  planets: Planet[];
  fleets: Fleet[];
  stats: TurnStats;
  winner: MatchWinner;
  interceptEvents?: InterceptEvent[];
}

export interface BotGameRules {
  bountyPlanetIds?: number[];
  maxOrdersPerTurn?: number;
  planetShipCap?: number;
  solarFlareInTurns?: number;
  neutralAwakenInTurns?: number;
  fleetIntercept?: boolean;
  space3d?: boolean;
}

export interface BotGameView {
  turn: number;
  maxTurns: number;
  planets: Planet[];
  fleets: Fleet[];
  myPlanets: Planet[];
  neutralPlanets: Planet[];
  enemyPlanets: Planet[];
  notMyPlanets: Planet[];
  myFleets: Fleet[];
  enemyFleets: Fleet[];
  distance: (sourceId: number, destinationId: number) => number;
  rules?: BotGameRules;
}

export interface BotInfo {
  id: string;
  name: string;
  level: number;
  tagline: string;
  description: string;
  color: string;
}

export interface Bot {
  info: BotInfo;
  decideOrders: (view: BotGameView) => Order[];
}

export type MapPresetId =
  | 'random'
  | 'spiral-galaxy'
  | 'nebula-ring'
  | 'twin-archipelago'
  | 'singularity-void'
  | 'classic-ring'
  | 'twin-bridges'
  | 'central-fortress'
  | 'cluster-clash'
  | 'hourglass-pass'
  | 'diamond-citadel'
  | 'meteor-belt'
  | 'binary-stars'
  | 'crossroads-nexus'
  | 'orbital-lanes'
  | 'hyperion-crown'
  | 'vortex-rift'
  | 'titan-bastion'
  | 'starlight-arch'
  | 'omega-colosseum';

export interface MapPresetInfo {
  id: MapPresetId;
  name: string;
  description: string;
}
