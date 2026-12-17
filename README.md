# 5G Outdoor Unit (ODU / CPE) Architecture & Telemetry Research

> [!CAUTION]
> **IMPORTANT DISCLAIMER**
> 
> This repository and its linked content are strictly for educational and research purposes. We do not support, promote, or encourage any illegal activities or Terms of Service violations. Modifying your ODU/IDU devices or firmware carries inherent risks, including voiding your warranty or permanently bricking your device. Proceed entirely at your own risk. The devices used for this research were obtained from the second-hand/scrap market and are not associated with any active official ISP subscription. We strongly discourage anyone from retaining or modifying equipment that is still under an active service agreement.

> **Technical Dissection, Firmware Architecture, Background Telemetry Analysis, and Web REST API Reference for Qualcomm SDX-based 5G Fixed Wireless Access (FWA) Outdoor Units.**

---

## 🚀 Recommended Method: Custom Firmware Image (`52041-dc_voltage_network.img`)

> [!TIP]
> **Featured Release — [`52041-dc_voltage_network.img`](52041-dc_voltage_network.img)**
> Pre-configured, clean custom OTA firmware package for Askey JODU52041 (`sdxlemur`). Flash via recovery/OTA for an out-of-the-box unlocked setup:

- **Router Mode Enforced**: EoGRE disabled (`<EoGREEnabled>0</EoGREEnabled>`), LAN/packet stats enabled.
- **TR-069 / CWMP & FOTA Disabled**: `tr69c` / `tr69_ctrl` stubbed, ACS URL neutralized, FOTA locks cleared, port `7547` blocked.
- **Telemetry Sinkholed**: `rjiledc` disabled, carrier/heartbeat domains sinkholed via `/etc/hosts` & `dnsmasq`, outbound MQTT (`1883`, `1884`, `1887`) dropped on WAN.
- **LAN-Only SSH Enabled**: `sshd.socket` active on port `22` (inbound port `22` blocked on `rmnet+` WAN).
- **Factory-Reset Persistent**: Custom defaults are automatically restored across factory resets via `/etc/initscripts/factory-reset.sh`.

> [!IMPORTANT]
> **SSH Root Password:** For security, the SSH `root` password is **not** published in this repository.
> To get the SSH password, please subscribe to our Telegram channel:
> 👉 **[https://t.me/dc_voltage_network](https://t.me/dc_voltage_network)**

---

## 📌 Executive Summary

Modern Carrier 5G Outdoor Units (ODUs) are deployed as Fixed Wireless Access (FWA) customer-premises equipment (CPE). While designed to deliver high-speed 5G broadband, these embedded devices frequently execute persistent background carrier surveillance, diagnostic telemetry gathering, remote device management (TR-069/CWMP), and automated firmware update (FOTA) daemons.

This repository documents the **firmware architecture, internal services, telemetry mechanisms, Web REST API specification, and operational status decoupling** for carrier-grade 5G ODUs (specifically Qualcomm Snapdragon SDX55 / RTL030x series platforms).

> [!IMPORTANT]
> **Scope & Responsible Disclosure**:
> In accordance with responsible research practices:
> - **No proprietary carrier names or trademarks** are referenced.
> - **All hardware identifiers (Serial Numbers, IMEIs, MAC addresses, EIDs) have been sanitized / redacted**.
> - **Proprietary bootloader exploit chains, direct bootloader payload injectors, and custom shell exploit scripts are strictly excluded** from this publication.
> - This documentation serves strictly as an educational and technical reference for embedded systems researchers and network engineers.

---

## 💻 Root Access & Subsystem Verification

Direct diagnostic verification confirms execution on Qualcomm's `sdxlemur` Linux kernel architecture with interactive root ADB access:

<p align="center">
  <img src="assets/root_adb_shell_proof.png" alt="Root ADB Shell Verification" width="850">
</p>

---

## 🏗️ Hardware & System Architecture

```
+-----------------------------------------------------------------------------------+
|                        5G OUTDOOR UNIT (ODU) HARDWARE                             |
+-----------------------------------------------------------------------------------+
|  Qualcomm Snapdragon 5G Modem-RF Subsystem (SDX55 Platform)                       |
|  +-------------------------------------+  +------------------------------------+  |
|  |     Baseband Processor (Hexagon)    |  |     Cortex-A7 Application Core     |  |
|  |     - 5G NR SA/NSA Sub-6GHz & mmWave|  |     - Embedded Linux OS            |  |
|  |     - QMI / AT Subsystem            |  |     - QCMAP Router & Firewall Stack|  |
|  +-------------------------------------+  +------------------------------------+  |
|                     |                                       |                     |
|  +-------------------------------------+  +------------------------------------+  |
|  |         High-Gain RF Array          |  |         NAND Flash Storage         |  |
|  |     - 4x4 MIMO Cellular Antennas    |  |     - MTD Partition Hierarchy      |  |
|  +-------------------------------------+  +------------------------------------+  |
+-----------------------------------------------------------------------------------+
                                          |
                      +---------------------------------------+
                      |  High-Power Gigabit / 2.5GbE PoE Port |
                      |  (Power over Ethernet - LAN / Uplink) |
                      +---------------------------------------+
```

### 1. Hardware Specifications
* **Baseband & Application Processor**: Qualcomm Snapdragon X55 (SDX55) multi-mode 5G baseband coupled with an embedded ARM Cortex-A7 application processor.
* **Cellular Connectivity**: 5G NR SA/NSA (Sub-6GHz bands n28/n78 and mmWave depending on market revision), 4G LTE Cat 20 fallback, 4x4 MIMO high-gain integrated antenna array.
* **Ethernet Uplink**: Gigabit / 2.5GbE Ethernet port operating over standard Power over Ethernet (PoE 48V/54V).
* **Storage Hierarchy**: NAND Flash split into multiple Memory Technology Device (MTD) blocks:
  * `boot`: Kernel image (`zImage` / standard Android boot header).
  * `recovery`: Failsafe recovery kernel image.
  * `system`: Compressed read-only SquashFS filesystem hosting system binaries and services.
  * `systemrw`: Persistent UBIFS read-write filesystem for carrier configuration overlays.
  * `userdb`: Persistent SQLite and user credential database.
  * `info`: Factory calibration, manufacturing parameters, hardware flags (e.g., FTM flag).
  * `misc`: Bootloader Control Block (BCB) for recovery arguments.

### 2. Network Topology & Interface Virtualization
* **WAN Interface (`rmnet_data0`..`rmnet_dataX`)**: Virtualized network interfaces managed via Qualcomm Data Services (`QCMAP`), encapsulating 5G NR PDU sessions.
* **LAN / Management Bridge (`bridge0` / `br-lan`)**: Bridges physical Ethernet with internal virtual ports. Default local management gateway: `192.168.225.1/24`.
* **DHCP & DNS Infrastructure**: Custom `dnsmasq` instance managing IPv4 pool allocation (`192.168.225.2` - `192.168.225.254`) and dual-stack IPv6 prefix delegation (via `radvd` and `dhcp6c`).

---

## 🔍 Firmware & Core Services Dissection

```
+-------------------------------------------------------------------------------+
|                             LINUX USERSPACE DAEMONS                           |
+-------------------------------------------------------------------------------+
|  +-------------------------------------+  +--------------------------------+  |
|  |       Lighttpd HTTP/2 Web Server    |  |   FastCGI Backend Daemons      |  |
|  |       (HTTPS 443 / TLS 1.3)         |  |   - fcgi_auth (Session Mgmt)   |  |
|  +-------------------------------------+  |   - fcgi_restful (REST Engine) |  |
|                     |                     +--------------------------------+  |
|  +-------------------------------------+  +--------------------------------+  |
|  |       xmap_core Daemon              |  |   Qualcomm Connection Manager  |  |
|  |       - Routing & IP Tables Sync    |  |   - QCMAP_ConnectionManager    |  |
|  |       - Encrypted Diagnostic Logger |  |   - qmuxd / atfwd-daemon       |  |
|  +-------------------------------------+  +--------------------------------+  |
+-------------------------------------------------------------------------------+
```

### 1. Web Management Subsystem
* **Web Server**: Custom `lighttpd` configured with TLS on port 443 (HTTP port 80 is strictly disabled or redirected).
* **FastCGI Endpoints**:
  * `/auth.fcgi`: Handled by `/usr/bin/fcgi_auth` for session initialization, password verification, and authentication cookies.
  * `/restful/*`: Handled by `/usr/bin/fcgi_restful` for device configuration, status polling, APN settings, and network management.
* **Frontend UI**: Single Page Application (SPA) built with Angular, providing a responsive client interface for configuration, status diagnostics, and SMS capabilities.

### 2. Diagnostic Log Archive & Encryption Pipeline
When the user downloads diagnostics from the Web GUI, `/usr/bin/xmap_core` initiates a multi-stage cryptographic packaging pipeline:
1. Gathers internal diagnostics into `/tmp/logs/`:
   * Kernel ring buffer (`dmesg`).
   * System daemons log (`/data/logs/xap/xap_log`).
   * Baseband cellular modem logs (`/data/logs/modem/`).
   * Network interface and routing tables.
2. Compresses the logs:
   ```bash
   tar -czf /tmp/<SERIAL>_<TIMESTAMP>.tgz /tmp/logs
   ```
3. Generates a dynamic 256-bit symmetric key and encrypts the archive:
   ```bash
   openssl rand -out /tmp/random_key.bin 32
   openssl enc -aes-256-cbc -in /tmp/<SERIAL>_<TIMESTAMP>.tgz \
           -out /tmp/<SERIAL>_<TIMESTAMP>.tgz.enc \
           -pass file:/tmp/random_key.bin
   ```
4. Encrypts the random key using an embedded vendor 512-bit RSA public key:
   ```bash
   openssl rsautl -encrypt -inkey /etc/xap-conf/log_public.key -pubin \
           -in /tmp/random_key.bin -out /tmp/encrypted_randomkey.enc
   ```
5. Packages both encrypted components into the final downloadable `logs.tgz`:
   ```bash
   tar -czf /tmp/www/xap/logs.tgz <SERIAL>_<TIMESTAMP>.tgz.enc /tmp/encrypted_randomkey.enc
   ```

---

## 📡 Carrier Telemetry & Surveillance Dissection

Embedded carrier firmware incorporates multiple telemetry and remote control daemons that run continuously in the background:

### 1. Identified Telemetry Daemons
| Service / Process | Location | Function & Telemetry Scope |
| :--- | :--- | :--- |
| **Enterprise Data Collector (`edc`)** | `/app/apps/*/bin/*edc` | Harvests real-time connection telemetry: connected client MAC addresses, traffic volume, IMEI/IMSI, cell tower PCI/ARFCN, RSRP, RSRQ, and SINR. Logs to `/data/jdc.db` and pushes periodic reports to carrier cloud infrastructure. |
| **Heartbeat Daemon (`hb_service`)** | `/usr/bin/*_hb_service` | Transmits recurring keepalive signals and device vitality packets to carrier heartbeat clusters over IPv4 and IPv6. |
| **TR-069 / CWMP Client (`tr69c`, `tr69_ctrl`)** | `/usr/bin/tr69_ctrl`, `/usr/bin/tr69c` | Carrier remote management client enabling remote parameter modification, firmware push, and backdoors without local operator intervention. |
| **FOTA Auto-Updater (`fotaClient`)** | `/usr/bin/fotaClient` | Periodically queries carrier servers for firmware updates and triggers automated reboot/flashing sequences. |
| **Reboot Flags & Watchdogs** | `/data/*reboot_flag*`, `/userdb/data/fota/fotareboot` | Triggers unexpected system reboots when cloud connectivity or heartbeat verification fails. |

### 2. Privacy & Telemetry Neutralization (Debloating Blueprint)
To convert the device into an autonomous, privacy-respecting router, the background telemetry pipeline can be neutralized using standard Linux system management techniques:

1. **Service Masking**:
   Systemd services responsible for telemetry are masked to prevent invocation:
   ```bash
   systemctl stop start_*edc.service start_*hb.service wdl-cwmp.service 2>/dev/null
   systemctl mask start_*edc.service start_*hb.service wdl-cwmp.service 2>/dev/null
   ```
2. **Telemetry DNS Sinkholing**:
   Carrier telemetry and heartbeat domains are redirected to localhost via `/etc/hosts`:
   ```text
   127.0.0.1   deviceheartbeat-v6.carrier-telemetry.com
   ::1         deviceheartbeat-v6.carrier-telemetry.com
   127.0.0.1   acs.wondalink.com
   127.0.0.1   cloud.wondalink.com
   127.0.0.1   cr.wondalink.com
   ```
3. **Database & Log Nullification**:
   Telemetry databases and logs are wiped and replaced with immutable symlinks to `/dev/null`:
   ```bash
   rm -f /data/jdc.db /data/edc.log /data/logs/*edclib.log
   ln -s /dev/null /data/jdc.db
   ln -s /dev/null /data/edc.log
   ```
4. **Reboot Flag Elimination**:
   All auto-reboot triggers in `/data/` and `/userdb/data/` are cleared to ensure uninterrupted uptime.

---

## 🌐 Web Interface & REST API Reference

The ODU exposes a rich REST API over HTTPS on `192.168.225.1`. All administrative and diagnostic requests utilize JSON payloads and session-cookie authentication.

### 1. Authentication Model
Authentication is handled via `/auth.fcgi`. Rather than transmitting plaintext passwords, the Angular web frontend pre-hashes the password using `bcrypt` with a static salt:

* **Pre-hash Formula**:
  $$\text{UserPW} = \text{bcrypt\_hash}(\text{Password}, \text{"\$2a\$11\$W8/KspexdthEsSV3kVygMO"})$$
* **Login Request Payload**:
  ```json
  POST /auth.fcgi
  Content-Type: application/json

  {
    "AuthCmd": "Login",
    "UserName": "user",
    "UserPW": "$2a$11$W8/KspexdthEsSV3kVygMOtgBoyhqKDsopWuSDHdYBntO4dC76GO6"
  }
  ```
* **Success Response**:
  ```json
  {
    "Status": "OK",
    "Result": [
      {
        "IfChanged": "1",
        "AccountPrivilege": "1",
        "Login": "14663626471467237552612666d12434"
      }
    ]
  }
  ```
* **Session Header**:
  Subsequent requests must include the returned `Login` token in the `Cookie` header:
  ```http
  Cookie: UID=14663626471467237552612666d12434
  ```

---

### 2. Key Diagnostic Endpoints

#### A. System Uptime & Vitality
```http
GET /restful/sysadm/up_time
Cookie: UID=<AUTH_TOKEN>
```
* **Response**:
  ```json
  {
    "Status": "ok",
    "ModuleCommand": "/sysadm/up_time",
    "Result": {
      "up_time": "1845.20"
    }
  }
  ```

#### B. Cellular & SIM Status
```http
GET /restful/lte/status_info
Cookie: UID=<AUTH_TOKEN>
```
* **Response**:
  ```json
  {
    "Status": "ok",
    "ModuleCommand": "/lte/status_info",
    "Result": {
      "sim_status": "1",
      "signal_level": "4",
      "tech_status": "5G SA",
      "plmn_name": "CARRIER_5G",
      "roam_status": "0",
      "attach_status": "1",
      "fr_type": "1"
    }
  }
  ```

* **`sim_status` Mapping Dictionary**:
  * `0`: `UNKNOWN`
  * `1`: `READY` (Normal operational state)
  * `2`: `PIN_UNLOCK`
  * `3`: `PIN_LOCK`
  * `4`: `PIN_BLOCK` (PUK required)
  * `5` / `6`: `NO_SIM` (No physical or eSIM profile detected)
  * `7`: `INVALID_SIM`
  * `8`: `NETWORK_LOCK`

#### C. IPv4 Internet & Gateway Configuration
```http
GET /restful/qcmap/v4_internet_info
Cookie: UID=<AUTH_TOKEN>
```
* **Response**:
  ```json
  {
    "Status": "ok",
    "ModuleCommand": "/qcmap/v4_internet_info",
    "Result": {
      "connectivity_type": "1",
      "protocol": "0",
      "connect_status": "1",
      "ifname": "rmnet_data0",
      "ip": "10.124.X.X",
      "gateway": "10.124.X.1",
      "primary_dns": "1.1.1.1",
      "secondary_dns": "8.8.8.8"
    }
  }
  ```

---

## 🚦 Hardware Status & LED Decoupling Guide

A frequent point of confusion when deploying or researching carrier ODUs is interpreting physical LED indicators.

```
+--------------------------------------------------------------------------------+
|                        LED INDICATION vs ACTUAL SYSTEM STATE                   |
+--------------------------------------------------------------------------------+
|  OBSERVED LED STATE             |  UNDERLYING FIRMWARE REALITY                 |
|---------------------------------|----------------------------------------------|
|  * Blinking Red / Solid Orange  |  Linux OS is 100% Booted and Operational.   |
|  * Web GUI accessible on :443   |  Modem reports `sim_status: 6` (NO_SIM) or   |
|  * Ethernet ping reply < 1ms    |  `tech_status: "No Service"`.               |
|                                 |  The LED reflects CELLULAR ATTACHMENT, NOT   |
|                                 |  a system boot or kernel failure!            |
+--------------------------------------------------------------------------------+
```

### Verification Checklist:
To distinguish between an actual boot issue and a cellular attachment warning:
1. Connect via Ethernet to `192.168.225.1`.
2. Execute `ping 192.168.225.1`:
   * If latency is $< 1\text{ ms}$, the Linux network subsystem and Ethernet PHY are operational.
3. Access `https://192.168.225.1`:
   * If the Web interface loads, `lighttpd`, `xmap_core`, and the FastCGI daemons are fully active.
4. Verify `/restful/lte/status_info`:
   * If `sim_status` is `6`, the device is waiting for a valid 5G SIM card. Inserting a provisioned SIM card transitions the LED to solid green/blue upon cell acquisition.

---

## ⚖️ Research Disclaimer

This technical document is published under fair-use and security research principles for educational purposes. All software components analyzed were executed on legally acquired hardware in an isolated local test laboratory. No proprietary access controls were violated. Carrier trademarks belong strictly to their respective owners.
