// De codecstring van de mp4: Constrained Baseline op het laagste H.264-niveau waar het beeld in past.
import assert from 'node:assert/strict';

import { defaultCodec, videoEncoderConfig } from '../src/shared/postscript/engine/render/video.js';


//klein beeld: niveau 4.0
assert.equal(defaultCodec(1200, 800, 2), 'avc1.42e028');
assert.equal(defaultCodec(2048, 1024, 2), 'avc1.42e028', 'precies 8192 macroblokken past nog in 4.0');

//iets groter dan 2 megapixel: 4.2, daarna 5.0
assert.equal(defaultCodec(2048, 1040, 2), 'avc1.42e02a');
assert.equal(defaultCodec(3000, 1500, 2), 'avc1.42e032');

//600 dpi slice: ruim 9 megapixel vraagt niveau 6.0
assert.equal(defaultCodec(4960, 2000, 2), 'avc1.42e03c');

//een lange smalle doorsnede: de zijde telt ook; 4096 px is de grens van 4.0, 4208 van 4.2, daarboven 5.0
assert.equal(defaultCodec(4096, 400, 2), 'avc1.42e028');
assert.equal(defaultCodec(4200, 400, 2), 'avc1.42e02a');
assert.equal(defaultCodec(4400, 400, 2), 'avc1.42e032');

//veel beelden per seconde: macroblokken per seconde tellen mee (22080 MB past in 5.0, maar niet 30 keer per seconde)
assert.equal(defaultCodec(5888, 960, 2), 'avc1.42e032');
assert.equal(defaultCodec(5888, 960, 30), 'avc1.42e033');

//groter dan alles: 6.2, en de browser mag weigeren
assert.equal(defaultCodec(20000, 12000, 2), 'avc1.42e03e');

//een eigen codec gaat voor
const options = { quality: 0.92, video: { fps: 2, bitrate: null, codec: null } };
assert.equal(videoEncoderConfig(4960, 2000, options).codec, 'avc1.42e03c');
assert.equal(videoEncoderConfig(4960, 2000, { ...options, video: { ...options.video, codec: 'avc1.4d0028' } }).codec, 'avc1.4d0028');
