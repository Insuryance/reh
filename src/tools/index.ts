import type { HwTool } from "../core/tool.js";
import { busCapture, busDecode, busScanDevices } from "./bus.js";
import { debugDumpMemory, debugProbe } from "./debug.js";
import { fwExtract, fwHandoffRea, fwScan, fwStrings, fwTriage } from "./firmware.js";
import { fwIndexComponents } from "./indexer.js";
import { flashDetect, flashRead } from "./flash.js";
import { evidenceAddFile, evidenceList, evidenceNote, hwDoctor, hwMethodology } from "./meta.js";
import { pcbAnalyzePhoto, pinoutScanGuide } from "./pcb.js";
import { busIdentifyUart, busSimulateUart } from "./uart.js";

/** The full hw tool catalog, in the order an investigation usually uses them. */
export const TOOLS = [
  hwMethodology,
  hwDoctor,
  evidenceNote,
  evidenceAddFile,
  evidenceList,
  pcbAnalyzePhoto,
  pinoutScanGuide,
  busScanDevices,
  busCapture,
  busDecode,
  busIdentifyUart,
  busSimulateUart,
  debugProbe,
  debugDumpMemory,
  flashDetect,
  flashRead,
  fwTriage,
  fwStrings,
  fwScan,
  fwExtract,
  fwIndexComponents,
  fwHandoffRea,
] as unknown as HwTool[];
