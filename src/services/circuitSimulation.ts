import type { CircuitDesign, Component, PinMapping } from '../types/circuit';

export interface DcSimulationResult {
  supported: boolean;
  message: string;
  nodeVoltages: Record<string, number>;
  componentCurrents: Record<string, number>;
  componentVoltages: Record<string, number>;
  totalSupplyCurrent: number;
  warnings: string[];
}

export interface RcTransientResult {
  supported: boolean;
  message: string;
  timeConstantSeconds?: number;
  capacitorVoltage?: number;
  resistorCurrent?: number;
  supplyVoltage?: number;
}

type Terminal = { componentId: string; pin: string };

class DisjointSet {
  private readonly parents = new Map<string, string>();
  find(item: string): string {
    const parent = this.parents.get(item);
    if (!parent) { this.parents.set(item, item); return item; }
    if (parent === item) return item;
    const root = this.find(parent);
    this.parents.set(item, root);
    return root;
  }
  union(a: string, b: string) { this.parents.set(this.find(a), this.find(b)); }
}

const terminalKey = ({ componentId, pin }: Terminal) => `${componentId}.${pin}`;

export function simulateRcTransient(
  design: CircuitDesign,
  elapsedSeconds: number,
  mode: 'charge' | 'discharge',
): RcTransientResult {
  const components = design.components;
  const sources = components.filter(component => component.electricalModel?.kind === 'dcSource');
  const resistors = components.filter(component => component.electricalModel?.kind === 'resistor');
  const capacitors = components.filter(component => component.electricalModel?.kind === 'capacitor');
  const modeled = components.filter(component => component.electricalModel);
  const fail = (message: string): RcTransientResult => ({ supported: false, message });

  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds < 0) return fail('Elapsed simulation time must be a non-negative number.');
  if (sources.length !== 1 || resistors.length !== 1 || capacitors.length !== 1
      || modeled.length !== components.length) {
    return fail('RC transient simulation supports exactly one modeled DC source, resistor, and capacitor, with no other components.');
  }

  const source = sources[0];
  const resistor = resistors[0];
  const capacitor = capacitors[0];
  const sourceModel = source.electricalModel;
  const resistorModel = resistor.electricalModel;
  const capacitorModel = capacitor.electricalModel;
  if (sourceModel?.kind !== 'dcSource' || resistorModel?.kind !== 'resistor' || capacitorModel?.kind !== 'capacitor'
      || !Number.isFinite(sourceModel.voltage) || sourceModel.voltage < 0
      || !Number.isFinite(resistorModel.resistanceOhms) || resistorModel.resistanceOhms <= 0
      || !Number.isFinite(capacitorModel.capacitanceFarads) || capacitorModel.capacitanceFarads <= 0
      || !source.pins.includes(sourceModel.positivePin) || !source.pins.includes(sourceModel.negativePin)
      || !capacitor.pins.includes(capacitorModel.positivePin) || !capacitor.pins.includes(capacitorModel.negativePin)) {
    return fail('An RC component model has invalid values or terminal pins.');
  }
  if (resistor.pins.length !== 2 || capacitorModel.positivePin === capacitorModel.negativePin
      || sourceModel.positivePin === sourceModel.negativePin) {
    return fail('The RC circuit has invalid or ambiguous component terminals.');
  }

  const sets = new DisjointSet();
  for (const mapping of design.pinMappings) {
    if (!mapping.sourceComponentId || !mapping.sourceComponentPin) continue;
    const from = components.find(component => component.id === mapping.sourceComponentId);
    const to = components.find(component => component.id === mapping.componentId);
    if (!from?.pins.includes(mapping.sourceComponentPin) || !to?.pins.includes(mapping.componentPin)) continue;
    sets.union(terminalKey({ componentId: from.id, pin: mapping.sourceComponentPin }), terminalKey({ componentId: to.id, pin: mapping.componentPin }));
  }
  for (const net of design.nets ?? []) {
    const terminals = net.terminals.filter(terminal =>
      components.some(component => component.id === terminal.componentId && component.pins.includes(terminal.pin)),
    ).map(terminalKey);
    if (terminals.length > 1) terminals.slice(1).forEach(terminal => sets.union(terminals[0], terminal));
  }
  const node = (component: Component, pin: string) => sets.find(terminalKey({ componentId: component.id, pin }));
  const supplyPositive = node(source, sourceModel.positivePin);
  const supplyNegative = node(source, sourceModel.negativePin);
  const resistorNodes = resistor.pins.map(pin => node(resistor, pin));
  const capacitorPositive = node(capacitor, capacitorModel.positivePin);
  const capacitorNegative = node(capacitor, capacitorModel.negativePin);
  const connectedAsSeries = resistorNodes.some((terminal, index) =>
    terminal === supplyPositive && resistorNodes[1 - index] === capacitorPositive,
  ) && capacitorNegative === supplyNegative;
  if (!connectedAsSeries || supplyPositive === supplyNegative || resistorNodes[0] === resistorNodes[1]) {
    return fail('The declared connections do not form source positive → resistor → capacitor positive → source negative.');
  }

  const timeConstantSeconds = resistorModel.resistanceOhms * capacitorModel.capacitanceFarads;
  const configuredInitialVoltage = capacitorModel.initialVoltage
    ?? design.simulation?.initialCapacitorVoltage
    ?? 0;
  const initialVoltage = mode === 'discharge' && configuredInitialVoltage === 0
    ? sourceModel.voltage
    : configuredInitialVoltage;
  if (!Number.isFinite(initialVoltage) || initialVoltage < 0 || initialVoltage > sourceModel.voltage) {
    return fail('The capacitor initial voltage must be between zero and the declared supply voltage.');
  }
  const exponent = Math.exp(-elapsedSeconds / timeConstantSeconds);
  const capacitorVoltage = mode === 'charge'
    ? sourceModel.voltage + (initialVoltage - sourceModel.voltage) * exponent
    : initialVoltage * exponent;
  const resistorCurrent = mode === 'charge'
    ? (sourceModel.voltage - capacitorVoltage) / resistorModel.resistanceOhms
    : -capacitorVoltage / resistorModel.resistanceOhms;

  return {
    supported: true,
    message: `Analytic first-order RC ${mode} response; ideal source, resistor, capacitor, and an ideal switch that connects the source only while charging. Discharge starts at the configured capacitor voltage (or the supply voltage when none is configured). No parasitics or component tolerances are modeled.`,
    timeConstantSeconds,
    capacitorVoltage,
    resistorCurrent,
    supplyVoltage: sourceModel.voltage,
  };
}

function connectMapping(mapping: PinMapping, components: Map<string, Component>, sets: DisjointSet) {
  const target = components.get(mapping.componentId);
  const source = mapping.sourceComponentId
    ? components.get(mapping.sourceComponentId)
    : [...components.values()].find(component => component.category === 'MCU');
  const targetPin = target?.pins.includes(mapping.componentPin) ? mapping.componentPin : undefined;
  const sourcePinName = mapping.sourceComponentPin || mapping.mcuPin;
  const sourcePin = source?.pins.includes(sourcePinName) ? sourcePinName : undefined;
  if (!target || !source || !targetPin || !sourcePin) return;
  sets.union(terminalKey({ componentId: source.id, pin: sourcePin }), terminalKey({ componentId: target.id, pin: targetPin }));
}

function solveLinearSystem(matrix: number[][], rhs: number[]): number[] | null {
  const n = rhs.length;
  const a = matrix.map((row, index) => [...row, rhs[index]]);
  for (let column = 0; column < n; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < n; row += 1) {
      if (Math.abs(a[row][column]) > Math.abs(a[pivot][column])) pivot = row;
    }
    if (Math.abs(a[pivot][column]) < 1e-12) return null;
    [a[column], a[pivot]] = [a[pivot], a[column]];
    const divisor = a[column][column];
    for (let entry = column; entry <= n; entry += 1) a[column][entry] /= divisor;
    for (let row = 0; row < n; row += 1) {
      if (row === column) continue;
      const factor = a[row][column];
      for (let entry = column; entry <= n; entry += 1) a[row][entry] -= factor * a[column][entry];
    }
  }
  return a.map(row => row[n]);
}

/**
 * DC modified-nodal analysis for resistor networks with ideal DC sources and
 * piecewise-linear LEDs. Capacitors, inductors, ICs, and firmware are not
 * approximated by this solver.
 */
export function solveDcCircuit(design: CircuitDesign): DcSimulationResult {
  const components = new Map(design.components.map(component => [component.id, component]));
  const modeled = design.components.filter(component => component.electricalModel);
  const sources = modeled.filter(component => component.electricalModel?.kind === 'dcSource');
  const resistors = modeled.filter(component => component.electricalModel?.kind === 'resistor');
  const leds = modeled.filter(component => component.electricalModel?.kind === 'led');
  const unsupported = modeled.filter(component => component.electricalModel?.kind === 'visualOnly');
  const fail = (message: string): DcSimulationResult => ({
    supported: false, message, nodeVoltages: {}, componentCurrents: {}, componentVoltages: {}, totalSupplyCurrent: 0,
    warnings: unsupported.map(component => `${component.name}: ${component.electricalModel?.kind === 'visualOnly' ? component.electricalModel.reason : ''}`),
  });

  if (sources.length === 0) return fail('No modeled DC source is present.');
  if (unsupported.length > 0) return fail('The circuit contains visual-only models and cannot be solved as an electrical network.');
  if (modeled.some(component => !['dcSource', 'resistor', 'led'].includes(component.electricalModel?.kind ?? ''))) {
    return fail('This numerical model currently supports DC sources, resistors, and LEDs only.');
  }

  const sets = new DisjointSet();
  const namedNets = new Map<string, string[]>();
  design.pinMappings.forEach(mapping => {
    connectMapping(mapping, components, sets);
    if (!mapping.netId) return;
    const target = components.get(mapping.componentId);
    const source = mapping.sourceComponentId ? components.get(mapping.sourceComponentId) : [...components.values()].find(component => component.category === 'MCU');
    const sourcePin = mapping.sourceComponentPin || mapping.mcuPin;
    if (target?.pins.includes(mapping.componentPin)) {
      const terminals = namedNets.get(mapping.netId) ?? [];
      terminals.push(terminalKey({ componentId: target.id, pin: mapping.componentPin }));
      if (source?.pins.includes(sourcePin)) terminals.push(terminalKey({ componentId: source.id, pin: sourcePin }));
      namedNets.set(mapping.netId, terminals);
    }
  });
  for (const net of design.nets ?? []) {
    const terminals = net.terminals.map(terminal => terminalKey(terminal));
    if (terminals.length > 0) terminals.slice(1).forEach(terminal => sets.union(terminals[0], terminal));
  }
  for (const terminals of namedNets.values()) terminals.slice(1).forEach(terminal => sets.union(terminals[0], terminal));
  const nodeFor = (component: Component, pin: string) => sets.find(terminalKey({ componentId: component.id, pin }));
  const groundSource = sources[0];
  const groundModel = groundSource.electricalModel;
  if (!groundModel || groundModel.kind !== 'dcSource') return fail('DC source model is malformed.');
  const ground = nodeFor(groundSource, groundModel.negativePin);
  const usedNodes = new Set<string>();
  modeled.forEach(component => {
    const model = component.electricalModel;
    if (model?.kind === 'dcSource') { usedNodes.add(nodeFor(component, model.positivePin)); usedNodes.add(nodeFor(component, model.negativePin)); }
    else if (model?.kind === 'led') { usedNodes.add(nodeFor(component, model.anodePin)); usedNodes.add(nodeFor(component, model.cathodePin)); }
    else if (model?.kind === 'resistor') {
      if (component.pins.length < 2) return;
      usedNodes.add(nodeFor(component, component.pins[0])); usedNodes.add(nodeFor(component, component.pins[1]));
    }
  });
  const nonGroundNodes = [...usedNodes].filter(node => node !== ground);
  const nodeIndex = new Map(nonGroundNodes.map((node, index) => [node, index]));
  const voltageSources = sources.map(component => ({ component, model: component.electricalModel }))
    .filter((entry): entry is { component: Component; model: Extract<NonNullable<Component['electricalModel']>, { kind: 'dcSource' }> } => entry.model?.kind === 'dcSource');
  const ledState = new Map(leds.map(component => [component.id, true]));
  let solution: number[] | null = null;
  let matrixSize = 0;
  const voltageValue = (node: string, solved: number[]) => node === ground ? 0 : solved[nodeIndex.get(node) ?? -1] ?? 0;

  for (let iteration = 0; iteration < 12; iteration += 1) {
    matrixSize = nonGroundNodes.length + voltageSources.length;
    if (matrixSize === 0) return fail('No connected electrical nodes were found.');
    const matrix = Array.from({ length: matrixSize }, () => Array<number>(matrixSize).fill(0));
    const rhs = Array<number>(matrixSize).fill(0);
    const stampConductance = (a: string, b: string, conductance: number, sourceCurrent = 0) => {
      const ai = nodeIndex.get(a); const bi = nodeIndex.get(b);
      if (ai !== undefined) { matrix[ai][ai] += conductance; if (bi !== undefined) matrix[ai][bi] -= conductance; rhs[ai] += sourceCurrent; }
      if (bi !== undefined) { matrix[bi][bi] += conductance; if (ai !== undefined) matrix[bi][ai] -= conductance; rhs[bi] -= sourceCurrent; }
    };
    for (const component of resistors) {
      const model = component.electricalModel;
      if (!model || model.kind !== 'resistor' || component.pins.length < 2 || !Number.isFinite(model.resistanceOhms) || model.resistanceOhms <= 0) continue;
      stampConductance(nodeFor(component, component.pins[0]), nodeFor(component, component.pins[1]), 1 / model.resistanceOhms);
    }
    for (const component of leds) {
      if (!ledState.get(component.id)) continue;
      const model = component.electricalModel;
      if (!model || model.kind !== 'led') continue;
      const resistance = Math.max(model.seriesResistanceOhms ?? 2, 0.1);
      stampConductance(nodeFor(component, model.anodePin), nodeFor(component, model.cathodePin), 1 / resistance, model.forwardVoltage / resistance);
    }
    voltageSources.forEach(({ component, model }, sourceIndex) => {
      const positive = nodeFor(component, model.positivePin); const negative = nodeFor(component, model.negativePin);
      const branch = nonGroundNodes.length + sourceIndex;
      const pi = nodeIndex.get(positive); const ni = nodeIndex.get(negative);
      if (pi !== undefined) { matrix[pi][branch] += 1; matrix[branch][pi] += 1; }
      if (ni !== undefined) { matrix[ni][branch] -= 1; matrix[branch][ni] -= 1; }
      rhs[branch] = model.voltage;
    });
    solution = solveLinearSystem(matrix, rhs);
    if (!solution) return fail('The circuit is floating, disconnected, or has conflicting ideal sources; no stable DC operating point was found.');
    let changed = false;
    for (const component of leds) {
      const model = component.electricalModel;
      if (!model || model.kind !== 'led') continue;
      const forwardVoltage = voltageValue(nodeFor(component, model.anodePin), solution) - voltageValue(nodeFor(component, model.cathodePin), solution);
      const nextOn = forwardVoltage > model.forwardVoltage + 1e-7;
      if (nextOn !== ledState.get(component.id)) { ledState.set(component.id, nextOn); changed = true; }
    }
    if (!changed) break;
  }
  if (!solution) return fail('The DC solver did not converge.');

  const nodeVoltages = Object.fromEntries(nonGroundNodes.map(node => [node, voltageValue(node, solution!)]));
  const componentCurrents: Record<string, number> = {};
  const componentVoltages: Record<string, number> = {};
  for (const component of resistors) {
    const model = component.electricalModel;
    if (!model || model.kind !== 'resistor' || component.pins.length < 2) continue;
    const drop = voltageValue(nodeFor(component, component.pins[0]), solution) - voltageValue(nodeFor(component, component.pins[1]), solution);
    componentVoltages[component.id] = drop;
    componentCurrents[component.id] = drop / model.resistanceOhms;
  }
  for (const component of leds) {
    const model = component.electricalModel;
    if (!model || model.kind !== 'led') continue;
    const drop = voltageValue(nodeFor(component, model.anodePin), solution) - voltageValue(nodeFor(component, model.cathodePin), solution);
    componentVoltages[component.id] = drop;
    componentCurrents[component.id] = ledState.get(component.id) ? Math.max(0, (drop - model.forwardVoltage) / Math.max(model.seriesResistanceOhms ?? 2, 0.1)) : 0;
  }
  let totalSupplyCurrent = 0;
  voltageSources.forEach(({ component }, index) => {
    const branchCurrent = solution![nonGroundNodes.length + index];
    componentCurrents[component.id] = Math.abs(branchCurrent);
    const model = component.electricalModel;
    if (model?.kind === 'dcSource') componentVoltages[component.id] = model.voltage;
    totalSupplyCurrent += Math.abs(branchCurrent);
  });
  const warnings = ['Ideal DC supplies and constant-forward-voltage LED models are used. Wire resistance, thermal effects, tolerances, and transient behavior are not included.'];
  for (const component of leds) {
    if ((componentVoltages[component.id] ?? 0) < -0.1) warnings.push(`${component.name} is reverse biased in the declared wiring; its modeled current is zero.`);
  }
  return {
    supported: true,
    message: `DC operating point solved for ${resistors.length} resistor(s), ${leds.length} LED(s), and ${sources.length} source(s). Capacitors, inductors, active ICs, and firmware behavior are outside this model.`,
    nodeVoltages, componentCurrents, componentVoltages, totalSupplyCurrent,
    warnings,
  };
}
