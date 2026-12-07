# Electrical Engineering Circuit Topologies: Micro-to-Macro Field Reference

## 1. Micro-Scale Sub-Circuits (Passives, Signaling & Clocks)

### 1.1 Decoupling & Bypass Networks
- **Topology:** `100 nF` (0402/0603 X7R MLCC) placed as close as possible (`< 2 mm`) to every IC `VDD`/`VSS` pin pair, backed by local `4.7 µF–22 µF` bulk MLCCs or polymer caps.
- **Failure Impact:** A single flex-cracked or shorted MLCC anywhere on a shared rail (`3.3V_ALW`, `VCC_CORE`, `ECU_5V`) drags the entire power rail to `0 Ω` GND. Visually, a shorted MLCC often shows **zero external damage** — locate via milliohm tracking, thermal camera, or IPA evaporation with current-limited voltage injection (`1V`, `≤ 1A`).
- **Look-Alike Trap:** Matte black `FB` ferrite beads sit in series with power rails and read `< 1 Ω` end-to-end when healthy; never pull a ferrite bead thinking it is a shorted MLCC.

### 1.2 I2C, SPI, CAN & Bus Pull-Ups / Termination
- **I2C / SMBus:** Open-drain `SDA`/`SCL` lines require `2.2 kΩ–10 kΩ` pull-ups to `3.3V` or `5V` (e.g., `472` = `4.7 kΩ`, `103` = `10 kΩ`). A knocked-off pull-up holds a line floating/low and halts BIOS/PMIC/sensor communication.
- **SPI (BIOS Flash / ECU EEPROM):** `22 Ω–33 Ω` series damping resistors on `CLK/MOSI/MISO` + `10 kΩ` pull-up on `/CS`. A single missing `33 Ω` `0402` resistor prevents motherboard POST.
- **Automotive CAN-Bus (NMAX ABS / ECU):** `120 Ω` differential termination (often split into two `60.4 Ω` / `62 Ω` resistors with a `4.7 nF` center cap to GND) + common-mode choke + `NUP2105L` TVS right before `TJA1050`/`TJA1051`. Healthy unpowered vehicle bus measures `~60 Ω` (two 120 Ω ends in parallel) or `120 Ω` on a standalone bench ECU/ABS unit.

### 1.3 USB-C CC1 / CC2 Sink Configuration (`5.1 kΩ`)
- **Rule:** Every USB-C UFP (sink) device MUST have two **separate** `5.1 kΩ ±1%` resistors (`512`, `5101`, or EIA-96 `69B` = `5.11 kΩ`) from `CC1` to `GND` and `CC2` to `GND`.
- **Failure Mode:** Missing, knocked-off, or shared single `5.1 kΩ` resistor causes USB-C PD chargers (C-to-C cable) to output **`0V` on VBUS** while legacy USB-A-to-C cables still provide `5V`.

### 1.4 Crystal Oscillator Load Networks (`Y` + Two `C0G/NP0` Caps)
- **Topology:** Quartz crystal (`8/12/16/24/40 MHz` or `32.768 kHz`) with two pale-beige `C0G/NP0` load capacitors (`10 pF–22 pF`) to GND.
- **Failure Mode:** Hairline crack in crystal or knocked-off load cap stops MCU/CH340G/ECU clock completely—rails read normal `3.3V`/`5V`, current draw stays flat low, and USB/CAN never enumerates.

---

## 2. Mid-Scale Power & Control Stages

### 2.1 Linear Regulators (LDO) vs. Synchronous/Asynchronous Buck & Boost Converters
- **LDO (`AMS1117`, `LM7805`, `TLE4275`):** Simple 3-terminal linear drop (`P_diss = (VIN - VOUT) * IOUT`). Failure mode: VIN-to-VOUT internal short passes full upstream rail (e.g., `12V` or `5V`) straight into `3.3V` logic, destroying the MCU/SoC.
- **Buck Converter (`MP1584`, `XL4015`, `LM2596`, `TPS51225`):** High-side switch + low-side MOSFET (synchronous) or Schottky catch diode (`SS34`, asynchronous) + power inductor `L` + bootstrap cap (`100 nF` between `SW` and `BST`) + feedback divider `FB`.
  - *Shorted High-Side FET:* Sends `19V` (laptop) or `12V` (ECU) straight onto the `3.3V/5V/1.2V` rail.
  - *Shorted Catch Diode (`SS34`) or Low-Side FET:* Drags `SW` node to GND; buck controller overheats or enters hiccup protection.
  - *Open/Drifted Feedback Divider (`R_top`/`R_bot`):* Forces runaway overvoltage or collapsed output.
- **Boost Converter (`MT3608`):** Input -> Inductor -> SW FET to GND + Schottky diode to Output. Open feedback divider drives `VOUT` above rated `28V`, instantly blowing internal SW switch.

### 2.2 Li-Ion BMS Protection (`TP4056` + `DW01A` + `FS8205A`)
- **Topology:** `TP4056` regulates `4.20V` CC/CV charging (`I_chg = 1200 / R_prog`). `DW01A` monitors cell voltage and current drop across back-to-back `FS8205A` dual N-MOSFETs in the negative rail (`B-` to `P-`).
- **Diagnostic Trap:** After an over-discharge (`< 2.4V`) or short-circuit trip, `DW01A` latches `OD` low so `P+` to `P-` reads `0V` even though `B+` to `B-` reads `3.6V`. Always check `B+`/`B-` directly before declaring a dead cell!

### 2.3 H-Bridge & Solenoid / ABS Pump Drivers (`IRFZ44N`, Automotive High/Low-Side Drivers)
- **Topology:** High-current MOSFETs driving inductive loads (DC motors, ABS hydraulic pump motor, solenoid valves) protected by fast flyback/freewheeling diodes.
- **Automotive ABS/ECU Failure Mode:** Locked ABS pump or failed flyback diode produces >60V inductive kickback that punches through MOSFET `D-S` into a dead short (causing ABS pump to run continuously with ignition OFF) or cracks the solder fillet on the DPAK/D2PAK thermal tab due to thermal cycling.

---

## 3. Macro-Scale Power Systems & IPC-A-610 Inspection Standards

### 3.1 AC-to-DC SMPS Primary ("Hot") vs. Secondary ("Cold") Isolation Barrier
- **DANGER ZONE — PRIMARY ("HOT") SIDE:** Mains AC input -> Fuse `F1` -> NTC/MOV `RV1` -> Common-mode choke -> Bridge Rectifier -> **Bulk `400V–450V` Electrolytic Capacitor (`320V–340V DC` on 230VAC mains, `165V DC` on 120VAC mains!)** -> Primary PWM Switching MOSFET -> Flyback Transformer `T1` primary winding.
- **ISOLATION BARRIER:** Physical milled PCB air slot crossed ONLY by the Flyback Transformer `T1`, Optocoupler `PC817`, and safety-rated blue `Y1/Y2` suppression capacitor.
- **SECONDARY ("COLD") SIDE:** `T1` secondary -> Fast Schottky rectifier -> Output bulk filter caps -> `TL431` precision reference driving `PC817` LED -> Low-voltage DC output.
- **Safety Mandate:** Bulk `400V` capacitors retain lethal charge long after unplugging! ALWAYS verify `< 5V DC` across the bulk capacitor terminals with a CAT-III multimeter and safely discharge through a power resistor (`1 kΩ–10 kΩ, 5W`) before touching, soldering, or probing.

### 3.2 3-Phase FOC / BLDC Inverter Bridges
- **Topology:** 3 half-bridges (6 power MOSFETs/IGBTs for Phases U, V, W) driven by 3 bootstrap gate drivers (`IR2101`/`DRV8301`) with low-ohm shunt resistors (`R005`–`R050`).
- **Failure Mode:** Shoot-through or phase-to-phase short blows one high-side and one low-side FET simultaneously plus the low-ohm gate resistor (`10 Ω–22 Ω`) and shunt resistor. Always check all 6 FETs (`D-S` and `G-S`) and all 6 gate resistors before repowering.

### 3.3 IPC-A-610 Solder Joint & Surface Defect Acceptance Criteria
- **Ideal Wetting:** Smooth, shiny (or uniform satin for lead-free SAC305) concave fillet with wetting angle `< 90°` climbing cleanly onto lead heel and toe.
- **Cold / Disturbed Joint:** Dull, grainy, crystalline, or convex ball-like fillet; high resistance or intermittent open under vibration.
- **Cracked Solder Ring (Automotive ECU / NMAX ABS Classic):** Dark circular hairline crack ringing a through-hole connector, relay, or inductor pin inside the solder cone. Caused by engine/road vibration + thermal fatigue; often passes static probe pressure but fails intermittently on the vehicle!
- **Solder Bridge:** Unintended metallic web shorting adjacent pads/legs (common on `0.4–0.5 mm` QFN/LQFP pins). *Distinguish from specular ring-LED glare or clear/amber rosin flux bridges!*
- **Tombstoning:** One end of an SMD passive lifts vertically off its pad due to unequal reflow wetting/thermal mass.
- **Lifted / Torn Pad:** Copper land detached from FR-4 substrate; requires jumper micro-wire (`0.1 mm` enameled copper) to nearest via/trace + UV soldermask cure.
- **Dendritic Liquid Corrosion:** White/chalky tin-oxide crust or green/teal copper-chloride growth bridging adjacent leads/vias under moisture + bias voltage (classic NMAX ABS moisture ingress & laptop motherboard spill fault). Requires IPA/ultrasonic cleaning, dark-via continuity checks, and conformal re-coating on automotive modules.
