export interface LabStep {
  stepNumber: number;
  title: string;
  instruction: string;
  caution?: string;
}

export interface LabGuide {
  prerequisites: string[];
  breadboardWiringSteps: LabStep[];
  testingProcedure: string[];
  troubleshootingTips: string[];
  voltageSupplyNote: string;
}

export interface Component {
  id: string;
  name: string;
  description: string;
  category: 'MCU' | 'Sensor' | 'Actuator' | 'Power' | 'Passive' | 'Connector';
  package: string;
  estimatedCost: number;
  pins: string[];
  operatingVoltage?: number; // Added for DRC (e.g. 3.3 or 5)
  maxCurrent_mA?: number;    // Estimated maximum operating current consumed in this design
  pinDescriptions?: Record<string, string>; // e.g. { "VCC": "3.3V Power", "SDA": "I2C Data" }
  /** Explicit model parameters used by the supported numerical simulator. */
  electricalModel?: ElectricalModel;
  /** Optional normalized placement hint for circuit views. */
  position?: { x: number; z: number; rotation?: number };
}

export type ElectricalModel =
  | { kind: 'resistor'; resistanceOhms: number }
  | { kind: 'dcSource'; voltage: number; positivePin: string; negativePin: string }
  | { kind: 'led'; forwardVoltage: number; seriesResistanceOhms?: number; anodePin: string; cathodePin: string }
  | { kind: 'capacitor'; capacitanceFarads: number; positivePin: string; negativePin: string; initialVoltage?: number }
  | { kind: 'visualOnly'; reason: string };

export interface PinMapping {
  mcuPin: string;
  componentId: string;
  componentPin: string;
  sourceComponentId?: string;
  /** Pin on sourceComponentId when a passive/component terminates the wire. */
  sourceComponentPin?: string;
  protocol: 'GPIO' | 'I2C' | 'SPI' | 'UART' | 'ADC' | 'PWM' | 'Power' | 'GND' | 'I2S';
  description: string;
  wireColor?: string; // Standard practical breadboard wire color (e.g. Red for 3.3V, Black for GND, Yellow for SDA)
  netId?: string;
}

export interface ElectricalNet {
  id: string;
  name: string;
  terminals: Array<{ componentId: string; pin: string }>;
}

export interface DrcRule {
  type: 'Error' | 'Warning' | 'Pass';
  message: string;
}

export interface CircuitDesign {
  id: string;
  title: string;
  description: string;
  components: Component[];
  pinMappings: PinMapping[];
  nets?: ElectricalNet[];
  firmwareCode: string;
  warnings: string[];
  drcReport?: DrcRule[];
  labGuide?: LabGuide;
  simulation?: {
    support: 'dc-resistive' | 'rc-transient';
    assumptions: string[];
    initialCapacitorVoltage?: number;
  };
}
