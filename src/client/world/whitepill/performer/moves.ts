import { choreograph, MOVES } from '../../concert/performer/moves';
import { beatAt } from '../score';

export const poseAt = choreograph(MOVES, beatAt);
