/* Additive type augmentation for live Dynasty API RosterPlayer fields. */
import "cfb27-dynasty";

declare module "cfb27-dynasty" {
  export interface RosterPlayer {
    injured?: boolean;
  }
}
