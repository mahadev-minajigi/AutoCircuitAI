import assert from 'node:assert/strict';
import test from 'node:test';
import { solveDcCircuit } from '../src/services/circuitSimulation.ts';

function makeCircuit(arrangement, ledCount, voltage = 9) {
  const resistorCount = arrangement === 'series' ? 1 : ledCount;
  const components = [
    { id: 'battery', name: `${voltage}V battery`, category: 'Power', pins: ['positive', 'negative'], electricalModel: { kind: 'dcSource', voltage, positivePin: 'positive', negativePin: 'negative' } },
  ];
  const resistance = arrangement === 'series' ? 330 : 1000;
  for (let index = 0; index < resistorCount; index += 1) {
    components.push({ id: `r${index + 1}`, name: 'Current-limiting resistor', category: 'Passive', pins: ['1', '2'], electricalModel: { kind: 'resistor', resistanceOhms: resistance } });
  }
  for (let index = 0; index < ledCount; index += 1) {
    components.push({ id: `d${index + 1}`, name: `Red LED ${index + 1}`, category: 'Actuator', pins: ['ANODE', 'CATHODE'], electricalModel: { kind: 'led', forwardVoltage: 2, seriesResistanceOhms: 2, anodePin: 'ANODE', cathodePin: 'CATHODE' } });
  }
  const pinMappings = [];
  const wire = (sourceId, sourcePin, targetId, targetPin) => pinMappings.push({ sourceComponentId: sourceId, sourceComponentPin: sourcePin, componentId: targetId, componentPin: targetPin, mcuPin: sourcePin, protocol: 'GPIO' });
  if (arrangement === 'series') {
    wire('battery', 'positive', 'r1', '1');
    wire('r1', '2', 'd1', 'ANODE');
    for (let index = 1; index < ledCount; index += 1) wire(`d${index}`, 'CATHODE', `d${index + 1}`, 'ANODE');
    wire(`d${ledCount}`, 'CATHODE', 'battery', 'negative');
  } else {
    for (let index = 0; index < ledCount; index += 1) {
      wire('battery', 'positive', `r${index + 1}`, '1');
      wire(`r${index + 1}`, '2', `d${index + 1}`, 'ANODE');
      wire(`d${index + 1}`, 'CATHODE', 'battery', 'negative');
    }
  }
  return { components, pinMappings };
}

test('single 9V LED design solves to a current-limited operating point', () => {
  const result = solveDcCircuit(makeCircuit('series', 1, 9));
  assert.equal(result.supported, true);
  assert.ok(Math.abs(result.componentCurrents.d1 - 0.021) < 0.001);
  assert.ok(Math.abs(result.totalSupplyCurrent - result.componentCurrents.d1) < 1e-9);
});

test('three parallel LEDs have three independent current-limiting branches', () => {
  const result = solveDcCircuit(makeCircuit('parallel', 3, 9));
  assert.equal(result.supported, true);
  for (const id of ['d1', 'd2', 'd3']) assert.ok(result.componentCurrents[id] > 0.006 && result.componentCurrents[id] < 0.008);
  assert.ok(Math.abs(result.totalSupplyCurrent - 3 * result.componentCurrents.d1) < 1e-8);
});

test('three series LEDs share one branch and use summed forward voltage', () => {
  const result = solveDcCircuit(makeCircuit('series', 3, 9));
  assert.equal(result.supported, true);
  for (const id of ['d1', 'd2', 'd3']) assert.ok(Math.abs(result.componentCurrents[id] - 0.009) < 0.001);
  assert.ok(Math.abs(result.totalSupplyCurrent - result.componentCurrents.d1) < 1e-9);
});

test('reverse-biased LED produces zero modeled current and a warning', () => {
  const circuit = makeCircuit('series', 1, 9);
  circuit.pinMappings.find(mapping => mapping.componentId === 'd1' && mapping.componentPin === 'ANODE').componentPin = 'CATHODE';
  circuit.pinMappings.find(mapping => mapping.sourceComponentId === 'd1').sourceComponentPin = 'ANODE';
  const result = solveDcCircuit(circuit);
  assert.equal(result.supported, true);
  assert.equal(result.componentCurrents.d1, 0);
  assert.ok(result.warnings.some(warning => /reverse biased/.test(warning)));
});

test('unmodeled designs are explicitly reported as unsupported', () => {
  const result = solveDcCircuit({ components: [], pinMappings: [] });
  assert.equal(result.supported, false);
  assert.match(result.message, /No modeled DC source/);
});
