// Shared shapes for the sector strategies. Each strategy lives in its own file and only reads these.

// One index at the checkpoints. Values are % change vs yesterday's close; ranks run 1 = highest.
export type PickInput = {
  key: string;
  name: string;
  open: number;
  c920: number;
  c925: number;
  rankOpen: number;
  rank925: number;
};

export type BullishTier = 'golden' | 'silver' | 'bronze';

export type Pick = PickInput & {
  tier: BullishTier;
  dip: number;
  score: number;
};
