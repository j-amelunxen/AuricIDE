import { average, add } from '@/math';
import { sum, LIMIT } from './math/sum';
import * as shapes from '@shapes';
import type { Circle } from './shapes/circle';
import { Square } from './shapes';
import DefaultSquare from './shapes/Square';
import { client } from './client';
import { missing } from './nowhere';
import { useThing } from 'some-library';

const values = [1, 2, LIMIT];
console.log(sum(values), add(values), average(values));

const circle: Circle = new shapes.Disc();
const tone: shapes.Tone = shapes.Tone.Dark;
client.send(String(circle.area()));
console.log(Square, DefaultSquare, tone, missing, useThing);
