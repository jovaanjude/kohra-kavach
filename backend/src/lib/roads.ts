/** Full road geometry. Only the brake Lambda imports this (it is ~1.2 MB). */
import { buildSnapIndex } from '@kk/geo';
import epeN from '#roads/EPE-N.json';
import epeS from '#roads/EPE-S.json';
import yewN from '#roads/YEW-N.json';
import yewS from '#roads/YEW-S.json';

export const snapIndex = buildSnapIndex([yewS, yewN, epeS, epeN]);
