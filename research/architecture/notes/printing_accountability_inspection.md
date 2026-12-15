# Printing Accountability and Inline Inspection: Design Reference for TrueScan Phase 2

Research date: 2026-12-15. Scope: how serialized-code printing is controlled, verified and reconciled at the printer or converter, and how printing vendors are held accountable. Search budget was limited (about 17 tool calls). Several primary sources (TraceLink, GS1 PDF guideline, Automate.org, Scantrust help pages) returned HTTP 403 to the fetcher. In those cases, findings come from search-result summaries of the named page and are marked "(via search summary)". Treat those as lower-confidence until someone reads the page directly.

## Q1. Serialization architecture levels (L1–L5), serial allocation to lines, and reporting of unused and rejected codes

### Takeaway
Pharma serialization vendors use a five-layer model:
- L1: printers, cameras and sensors on the line.
- L2: line controller.
- L3: site server, which holds the serial-number pools.
- L4: enterprise system for compliance and partner exchange.
- L5: network or cloud, linking CMOs, markets and regulators. Some vendors also generate serials here.

Serials flow down the stack in pools and production events flow back up. The level numbering is not consistent across vendors, though: some documents use ISA-95 "Levels 0–4". For TrueScan, the cloud is effectively L4/L5, and a printer-side station acts as L2/L3.

### Cited Findings
- Optel defines the levels as follows:
  - L1: "printers, cameras, and sensors" that mark and verify each unit.
  - L2: a line controller that coordinates L1 devices and local line logic.
  - L3: a site system that "manages serial number pools, line orchestration, and site-wide production data".
  - L4: enterprise compliance reporting, master data, partner data exchange and regulatory submissions.
  - L5: coordination across sites, CMOs and markets.
  — [Optel, Pharmaceutical Serialization Guide](https://www.optelgroup.com/en/blog/pharmaceutical-serialization-guide/)
- Optel says serial numbers must be generated, "allocated to production lines," and tracked so that none is reused or duplicated across markets. With CMOs, the brand owner decides who issues numbers and how pools are transferred and reconciled. — [Optel guide](https://www.optelgroup.com/en/blog/pharmaceutical-serialization-guide/)
- Optel: immediately after printing, a vision system reads the code back to confirm it is legible, correctly formatted and matches the intended data. A code that fails "has to be rejected before it leaves the line". — [Optel guide](https://www.optelgroup.com/en/blog/pharmaceutical-serialization-guide/)
- TraceLink describes L3 as line software that "maps with your L1 to manage hardware and printing systems in conjunction with your packaging line". (via search summary) — [TraceLink, The 5 levels of serialization](https://www.tracelink.com/resources/resource-center/the-5-levels-of-serialization-and-information-management.md)
- Contract Pharma describes an L5 database that "will generate serial numbers for assigning to individual saleable units as well as other packaging levels". So in some architectures generation sits at L5, not L3/L4. (via search summary) — [Contract Pharma, Serialization Level 5 Solution](https://www.contractpharma.com/contents/view_features/2021-03-01/serialization-level-5-solution)
- Pharmaceutical Processing World says that "according to ISA95, there are five levels … consisting of Levels 0–4", a different numbering from the vendors' L1–L5. (via search summary) — [Pharmaceutical Processing World, Level 4 serialization explained](https://www.pharmaceuticalprocessingworld.com/level-4-serialization-explained/)
- Optel's playbook (2026) and Domino's 2025–26 serialization guide are further current vendor references on this architecture. I did not read their contents. — [Optel single-partner serialization playbook PDF](https://www.optelgroup.com/app/uploads/2026/03/lm_en_the-single-partner-serialization-playbook.pdf); [Domino serialization guide 2025–26 PDF](https://www.domino-printing.com/resources/English/Guides/2025-NA/From-Compliance-to-Competitive-Advantage-Serialization-Guide-for-Pharma-Manufacturers-2025-26.pdf)

### Inferences
- The pattern maps directly onto TrueScan Phase 2:
  - The TrueScan cloud (L4/L5) issues a bounded, signed block of codes per work order.
  - A printer-side station (L2/L3) streams the codes to the press and runs inline readback.
  - The station returns a per-code status: printed-OK, rejected, voided, or unused-returned.
- The key accountability invariant in pharma-style systems is that every allocated serial ends in exactly one terminal state. "Never reused or duplicated" (Optel) implies serials that are not returned stay retired rather than being reissued.
- Because vendors disagree on numbering, TrueScan docs should define their own levels explicitly and not just say "L3".

### Gaps
- I could not retrieve the exact message flow for serial pool requests and commissioning events (for example, TraceLink or Systech "commission / decommission / destroyed" event semantics, or OPEN-SCS / EPCIS event types). The TraceLink page returned 403.
- I found no primary source from Systech, Antares Vision or Laetus in this pass.
- Pool sizing practice (how many serials per line request, or buffer policy) was not found.

## Q2. Inline vision inspection: hardware, ISO/IEC 15415 and 29158 parameters, required grades, verifier vs reader

### Takeaway
- **What the standards measure.** ISO/IEC 15415 (printed 2D) and ISO/IEC 29158 (DPM) grade:
  - decodability;
  - contrast (SC, or CC under 29158);
  - modulation (MOD, or CM);
  - fixed pattern damage;
  - axial and grid nonuniformity;
  - unused error correction;
  - since the 2024 edition of 15415, print growth.

  The overall grade is the worst parameter.
- **What GS1 requires.** GS1 specifies quality as grade/aperture/wavelength, for example 1.5/08/660 for GS1 DataMatrix. Grade 1.5 is the bottom of the "C" band on the continuous scale.
- **Verifier vs reader.** A reader only decodes. A verifier is a calibrated instrument, conforming to ISO/IEC 15426-2 for 2D, that grades against 15415.
- **Validation.** Inline systems often perform "validation": a subset of the parameters, or non-conformant optics. This is not full ISO verification.

### Cited Findings
**ISO/IEC 15415 parameters (Keyence guide)** — [Keyence 2D/DPM Verification Guide](https://www.keyence.com/resources/barcode-2d-code-verification-guide_689418002.jsp)
- **DEC (Decode):** whether the code decodes using the standard's reference algorithm.
- **SC (Symbol Contrast):** brightness difference between the dark and light parts of the code. In the 2024 edition, Rmax and Rmin are averages of the brightest and darkest 1% of values.
- **MOD (Modulation):** variation of module reflectance relative to the symbol maximum and minimum. RM (Reflectance Margin) was merged into MOD in 2024.
- **FPD (Fixed Pattern Damage):** whether the finder and timing patterns and the quiet zone are intact. Keyence calls it "strict and easily lowered by scratches or nearby marking".
- **QR-specific:** FID (Format Information Damage) and VID (Version Information Damage, version 7 and above).
- **AN (Axial Nonuniformity):** squareness of cells relative to horizontal and vertical placement.
- **GN (Grid Nonuniformity):** how far each cell's centre is from its ideal position.
- **UEC (Unused Error Correction):** how much error-correction capacity remains.
- **PGH / PGV (Print Growth, horizontal and vertical):** became graded parameters in the 2024 edition.
- **CU (Contrast Uniformity):** added in 2024 for information only, not graded.

**Other parameter definitions**
- Cognex defines MOD as `MOD = 2*|R − GT| / SC` per module. It defines GNU as "the worst-case distance between the calculated center of a module and the ideal location", and UEC as "the percentage of error correction capability that is available for further incorrect modules". (via search summary) — [Cognex DM475V ISO/IEC 15415 grading parameters](https://docs.cognex.com/dmst_619/web/EN/DM475V_Manual/Content/Topics/DM475V/TruCheck/ISO_IEC15415.htm); [Cognex In-Sight ISO/IEC 15415 reference](https://docs.cognex.com/is_650/web/EN/ise/Content/Reference/iso-iec-15415.htm)
- Microscan/Omron training material on causes of failure (via search summary) — [Microscan "Know your tech: ISO 15415" PDF](https://files.microscan.com/know-your-tech/tech_iso15415.pdf):
  - FPD affects the quiet zone, finder or clock pattern. A blocked printer nozzle or a faulty thermal element is a typical cause.
  - Low UEC comes from physical damage, bit errors, or excessive print growth.

**ISO/IEC 29158 (DPM)** — [Keyence guide](https://www.keyence.com/resources/barcode-2d-code-verification-guide_689418002.jsp)
- Replaces SC with CC (Cell Contrast) and MOD with CM (Cell Modulation), both based on average dark-cell and light-cell reflectance.
- Adds MR (Minimum Reflectance).
- Uses a threshold that minimises the variance within the dark-cell and light-cell populations. The 2024 edition of 15415 adopted this binarisation approach.

**Editions and grading scale**
- ISO/IEC 15415 edition 3 was published in December 2024. Sources mix it with the 2011 edition 2. (via search summary) — [VDE preview ISO/IEC 15415 ed3.0](https://vde-verlag.de/iec-normen/preview-pdf/info_isoiec15415{ed3.0}en.pdf)
- The 2011 editions used integer grades 4–0 (A–F). The 2024 edition of 15415 and the 2020+ editions of 29158 use continuous grades to one decimal place. — [Keyence guide](https://www.keyence.com/resources/barcode-2d-code-verification-guide_689418002.jsp)

  | Grade | Continuous range |
  |---|---|
  | A | 3.5–4.0 |
  | B | 2.5–3.4 |
  | C | 1.5–2.4 |
  | D | 0.5–1.4 |
  | F | below 0.4 (sic) |

- The 2025 edition of 29158 truncates grades instead of rounding them, so the same symbol can score lower. — [Keyence guide](https://www.keyence.com/resources/barcode-2d-code-verification-guide_689418002.jsp)
- ISO/IEC 15416 (1D) was also revised in 2025 to continuous grades. (via search summary) — [Keyence 1D verification guide](https://www.keyence.com/resources/barcode-2d-code-verification-guide_689418001.jsp)

**GS1 grade requirements**
- GS1 expresses quality as grade/aperture/wavelength (nm). A GS1 change notice lists GS1 DataMatrix at **1.5/08/660**. A GS1 solution-provider guide shows a DataMatrix entry at **1.5/12/660**, so the aperture code depends on X-dimension and application. (via search summary) — [GS1 GSCN 24-011 2D Verification](https://www.gs1.org/docs/barcodes/GSCN-24-011-2DVerification.pdf); [GS1 Solution provider 2D readiness](https://ref.gs1.org/sme-guidance/solution-provider-2d-readiness/)
- GS1 points to ISO/IEC 15415 for 2D verification and has a dedicated 2D Barcode Verification Process Implementation Guideline. The PDF returned 403. — [GS1 2D Barcode Verification Process Implementation Guideline](https://GS1.org/docs/barcodes/2D_Barcode_Verification_Process_Implementation_Guideline.pdf); [GS1 General Specifications index](https://ref.gs1.org/standards/genspecs); [GS1 2D barcode creation and printing playbook](https://ref.gs1.org/sme-guidance/2d-barcode-creation-and-printing-playbook/1.0.1/)
- Sources conflict on the acceptance threshold. One vendor summary treats grade 2.5 (B) or higher as acceptable for most GS1 applications. GS1's own spec notation sets the floor at 1.5 (C). The 1.5 figure is the normative minimum; the 2.5 figure is vendor guidance with a safety margin. (via search summary) — [EMP Tech, Barcode Verification vs Validation PDF](https://emptechgroup.com/wp-content/uploads/2022/01/Barcode-Verification-vs.-Validation.pdf)

**Verifier vs reader**
- Cognex: "A scanner checks if a code can be read. A verifier goes further — it grades the quality of the barcode against ISO and GS1 standards." (via search summary) — [Cognex barcode verifiers](https://go.cognex.com/am-barcode-verifiers-ppc-lp)
- ISO/IEC 15426-2 sets the conformance requirements for 2D verifier instruments: how a verifier's accuracy is tested. ISO/IEC 15415 defines the grading itself. The edition I found was the 2005 first edition, so check for a newer one. — [IEC webstore preview ISO/IEC 15426-2](https://webstore.iec.ch/p-preview/info_isoiec15426-2%7Bed1.0%7Den.pdf)
- Automate.org (A3) separates two levels of grading (via search summary) — [Automate.org, Understanding Machine Vision Verification of 1D and 2D Barcodes](https://www.automate.org/tech-papers/understanding-machine-vision-verification-of-1d-and-2d-barcodes):
  - "validation", which may check a subset of parameters;
  - true "verification", which must meet the full published standard (ISO 15415, ISO 15416, AIM DPM).
- An EMP Tech summary adds that verification "requires a 'precision test instrument' (Verifier) that is certified to conform to a specific ISO standard". (via search summary) — [EMP Tech PDF](https://emptechgroup.com/wp-content/uploads/2022/01/Barcode-Verification-vs.-Validation.pdf)

**Hardware vendors with ISO-grading products** (these sources confirm the products exist; I made no performance comparison)
- Cognex: DataMan 475V verifier with "TruCheck" grading, and In-Sight with ISO 15415 grading. — [Cognex DM475V docs](https://docs.cognex.com/dmst_619/web/EN/DM475V_Manual/Content/Topics/DM475V/TruCheck/ISO_IEC15415.htm); [Cognex In-Sight](https://docs.cognex.com/is_650/web/EN/ise/Content/Reference/iso-iec-15415.htm)
- Keyence — [Keyence guide](https://www.keyence.com/resources/barcode-2d-code-verification-guide_689418002.jsp)
- Microscan/Omron — [Microscan PDF](https://files.microscan.com/know-your-tech/tech_iso15415.pdf)
- Euresys Open eVision: a software library implementing 15415 for DataMatrix and QR. — [Euresys Open eVision ISO/IEC 15415](https://documentation.euresys.com/Products/OPEN_EVISION/OPEN_EVISION/en-us/Content/03_Using/4_Text_and_Code_Reading/9_Code_Grading/ISO-IEC_15415_for_Data_Matrix_and_QR_Codes.htm)

### Inferences
- **For the QR part of the label:**
  - Phase 2 can reuse 15415 parameters as its "print quality" check.
  - Phase 2 should record the per-parameter grades, not only pass/fail. Low UEC, FPD or print growth trends are early warnings of nozzle or thermal-element failure, per the Microscan causes.
  - A sensible design is a hard reject below 1.5 (GS1 floor) and a warning band at 1.5–2.5.
- **For the CDP:**
  - ISO 15415 does not grade a copy-detection pattern. CDP quality needs a separate TrueScan-specific metric, such as correlation or bit-error rate against the digital template; see Q3.
- **Inline cameras vs verifiers:**
  - Inline cameras on a press usually do validation. They read, check for duplicates or wrong codes, and grade approximately.
  - A periodic offline check with an ISO 15426-2-conformant verifier gives the auditable grade.
- **Duplicate and wrong-code detection** is a data check, not an optics check. The decoded payload is compared against the allocated list and a seen-set; this is standard in pharma line software per Optel's "matches the intended data".

### Gaps
- I did not retrieve the exact GS1 General Specifications section 5 tables (aperture values per X-dimension, QR Code grade spec, or whether consumer-facing "GS1 Digital Link QR" has its own spec). GS1 PDFs returned 403.
- I found no Datalogic application note in this pass.
- I found no source on inline inspection speeds or resolution for verifying codes on a web press at full speed.
- I found no source quantifying how closely inline validation grades agree with offline verifier grades.

## Q3. Print technologies for variable data and CDP resolution needs

### Takeaway
| Technology | Typical resolution | Fits fine CDPs? |
|---|---|---|
| Thermal inkjet (TIJ) | up to 600×600 dpi | Fine for QR/DataMatrix; doubtful for CDPs |
| Thermal transfer | typically 300 dpi (600 dpi exists) | Fine for QR/DataMatrix; doubtful for CDPs |
| HP Indigo digital offset | 812.8 dpi in academic CDP work (1×1 symbol of about 30 µm) | Used successfully for CDPs |

CDP authentication performance depends strongly on the specific printer and substrate. Commercial CDP vendors therefore bind each code batch to a declared press and substrate and calibrate per press, rather than relying on a universal DPI threshold.

### Cited Findings
- Videojet industrial TIJ printers use HP thermal inkjet cartridges at up to 600×600 dpi. TIJ and thermal transfer overprinters (up to 300 dpi) can both print machine-readable codes such as GS1-128 and DataMatrix. (via search summary) — [Videojet, High-resolution coding with thermal inkjet printers](https://www.videojet.com/?p=992)
- Thermal printheads: 12 dots/mm = 300 dpi, 24 dots/mm = 600 dpi. Computype says "there are certain industries and applications where 300 dpi just isn't enough, like serial numbers". (via search summary) — [Computype, What is barcode resolution and does DPI matter](https://computype.com/blog/what-is-barcode-resolution-and-does-dpi-matter/); [Barcode Factory 203/300/600 dpi](https://barcodefactory.com/solutions/thermal-printers/203,300,600dpi-label-printer)
- Chaban et al. (University of Geneva) printed CDPs on HP Indigo digital offset presses at **812.8 dpi with a 1×1 symbol size of about 30 µm**. They called this the best trade-off between print quality and distortion for those presses. (via search summary) — [Chaban et al., "Machine learning attack on copy detection patterns: are 1x1 patterns cloneable?", arXiv 2110.02176](https://arxiv.org/pdf/2110.02176)
- Chaban, Taran, Tutt, Belousov, Pulfer, Holotyak and Voloshynovskiy (2022) built a dataset on two industrial HP Indigo printers. They studied how printer type, substrate and printing resolution change the similarity between printed CDPs and their digital templates. They conclude "it is a matter of great importance to choose carefully the substrate or printer for CDP production." — [arXiv 2210.05343, "Printing variability of copy detection patterns"](https://arxiv.org/abs/2210.05343)
- Picard, Landry and Bolay (Scantrust, DocEng 2021) tested on a flexogravure press with a copy made using optics of about 5000 dpi. The bit error rate was about 20% for originals vs about 25% for copies. Margins are thin on conventional presses. (via search summary) — [Picard et al., "Counterfeit detection with QR codes" (ResearchGate PDF)](https://researchgate.net/profile/Justin-Picard/publication/353948106_Counterfeit_detection_with_QR_codes/links/61b4e9c11d88475981e1186b/Counterfeit-detection-with-QR-codes.pdf)
- Picard's patent US 8,913,299 generates pattern images at several resolutions, scores their similarity, and selects one. The resolution is chosen empirically per design rather than fixed. (via search summary) — [US 8,913,299 PDF](https://patentimages.storage.googleapis.com/ff/a2/b8/ad66aa15071dfe/US8913299.pdf)
- Scantrust: "The printing machine + substrate need to be specified at the time of code downloading. It is not possible to change it later." Scantrust partnered with HP Indigo, and with SCREEN (EQUIOS workflow for variable data at scale). (via search summary) — [Scantrust printing guideline](https://help.scantrust.com/hc/en-us/articles/11090717102620-Guideline-Printing-Scantrust-Secure-QR-Codes); [Packaging Europe, Scantrust for HP Indigo](https://www.packagingeurope.com/scantrust-launches-secure-packaging-and-authentication-solutions-for-hp-indigo-digital-presses/); [Packaging Gateway, SCREEN–Scantrust](https://www.packaging-gateway.com/news/screen-scantrust-combat-counterfeiting/)
- The EUIPO Anti-Counterfeiting Technology Guide has an entry on copy-detection patterns. I did not read its contents. — [EUIPO technology guide](https://euipo.europa.eu/anti-counterfeiting-and-anti-piracy-technology-guide/print/pdf/node/21)

### Inferences
- TrueScan should treat "press + substrate" as a first-class attribute of every work order, as Scantrust does. CDP verification thresholds should be calibrated per press and substrate profile.
- Phase 2 needs a press onboarding and calibration step: a proof sheet scanned and scored before a vendor is approved.
- If TrueScan targets small vendors with TIJ or thermal transfer at 300–600 dpi, the CDP cell size must be enlarged to match. This narrows the original-vs-copy margin, which is already thin per Picard (about 20% vs 25% BER). This needs empirical testing in `research/`.

### Gaps
- I did not confirm the HP Indigo native resolution from an HP spec sheet. The 812.8 dpi figure comes from the academic paper.
- I found no laser-marking or continuous inkjet (CIJ) source on CDP suitability.
- I found no published minimum DPI for CDPs from any standard. None appears to exist; CDP vendors treat it as proprietary per-press calibration.

## Q4. Reconciliation and accountability in secure printing (code files, counts, destruction, audit, ISO 14298, Intergraf, ISO 22382)

### Takeaway
- **Formal frameworks.** ISO 14298:2021 (+Amd 1:2024) is the management-system standard for security printers. It is certified against confidential Intergraf Certification Requirements (ICR), with a 3-year certificate and annual surveillance audits. ISO 22382 (tax stamps) is the closest public analogue for serialized-mark accountability. It has clauses on serialization and UIDs, production security, and handling of unused or damaged stamps, and its revision adds "recording and reconciliation".
- **Brand-protection practice (Scantrust).** Code files are tied to a declared press and substrate. Files are deleted after use and plates are destroyed. Printer QC scans are logged centrally. The printer is liable for out-of-tolerance codes.

### Cited Findings
**ISO 14298 and Intergraf**
- ISO 14298:2021 "Graphic technology — Management of security printing processes" specifies requirements for a security printing management system for security printers. It is a minimum baseline to which customer security requirements can be added. ISO 14298:2021/Amd 1:2024 has been published. (via search summary) — [ISO 14298:2021](https://www.iso.org/standard/80070.html); [ANSI preview ISO 14298:2021](https://webstore.ansi.org/preview-pages/ISO/preview_ISO+14298-2021.pdf)
- Certification uses criteria from INTERGRAF a.s.b.l. (Brussels). The Intergraf certification requirements "are exclusively available after a successful screening by INTERGRAF and they are strictly confidential". The certificate is valid 3 years, with annual surveillance audits and recertification. It can be combined with ISO 9001, 14001 and 27001. The source is a Swiss certification body's page about the 2013 edition. (via search summary) — [SQS, ISO 14298:2013](https://www.sqs.ch/en/services/products/iso-142982013)

**ISO 22382 (tax stamps)**
- Scope: "guidelines for the content, security, issuance and examination of physical tax stamps and marks", including serialization and unique identifiers. (via search summary) — [ISO 22382:2018](https://www.iso.org/standard/73859.html); [ISO 22382:2018 sample PDF](https://cdn.standards.iteh.ai/samples/73859/6a720cf0ebba4837a62f85e730117741/ISO-22382-2018.pdf)
- Structure of the 2018 edition (via search summary) — [ISO 22382:2018 sample](https://cdn.standards.iteh.ai/samples/73859/6a720cf0ebba4837a62f85e730117741/ISO-22382-2018.pdf):
  - Clauses 8.4–8.8: printing method, security features, substrates and tamper evidence.
  - Clause 10: production security, distribution, issuance, activation, and handling of unused or damaged stamps.
  - Clause 11: serialization and UID formats.
- The revision is in draft (ISO/DIS 22382). Its outline adds "Recording and reconciliation" and a "Procedure for invalid direct marks", expands digital printing and direct marking, and adds an annex on rating security features. (via search summary) — [ISO project 91198](https://www.iso.org/standard/91198.html); [ELOT draft ISO/DIS 22382](https://standardsdevelopment.elot.gr/drafts/12204)
- ISO news item on the tax stamp standard — [ISO news: New standard for excise duty stamps](https://www.iso.org/news/ref2353.html)

**Brand-protection printer practice (Scantrust)** (via search summary)
- Printing partners must "Destroy the plates with Scantrust secure graphics" and "Delete the files downloaded from Scantrust system after use". — [Scantrust printing guideline](https://help.scantrust.com/hc/en-us/articles/11090717102620-Guideline-Printing-Scantrust-Secure-QR-Codes)
- Scantrust's partner portal has separate work-order processes for secure-graphic, standard serialized and hybrid codes. It covers QR image generation for orders over 120K codes and handling of misprints and surplus labels. — [Scantrust Printer Partner category](https://help.scantrust.com/hc/en-us/categories/200404867-Printer-Partner); [Scantrust Production & Printing section](https://help.scantrust.com/hc/en-us/sections/360002598234-6-Production-Printing)
- QC is done with a phone-based Printer App and a QC device. "The scans of all QA activities are saved in the Scantrust system and can provide a detailed account of the variation." "The printer is responsible for any codes not printed within the tolerance range." Calibration prints one A4 proof sheet that is scanned with the Printer App. — [Scantrust printing guideline](https://help.scantrust.com/hc/en-us/articles/11090717102620-Guideline-Printing-Scantrust-Secure-QR-Codes); [Scantrust Secure Graphic printing recommendations](https://help.scantrust.com/hc/en-us/articles/360024016654-Printing-Partner-Secure-Codes-Printing-Recommendations-for-Scantrust-Secure-Graphic)

**Destruction and reconciliation analogues from government security printing** (via search summary)
- The US Bureau of Engraving and Printing records schedule covers "records documenting the physical examination, verification, and reconciliation of discrepancies in all accountable security products scheduled for destruction due to printing and processing imperfections or excess stock". — [NARA records schedule N1-318-05-001](https://www.archives.gov/records-mgmt/rcs/schedules/departments/department-of-the-treasury/rg-0318/n1-318-05-001_sf115.pdf)
- The Treasury Financial Manual requires a destruction certificate "identifying the specific plate and date of destruction". — [Treasury Financial Manual (archived)](https://webarchive.library.unt.edu/eot2008/20090114200141/http:/www.fms.treas.gov/tfm/vol1/v1p4c500.txt)
- SEC Rule 17Ad-19 requires controlled access, a retrievable record for each destroyed certificate, and supervised, witnessed destruction. This is a model for destruction-witness and record-keeping. — [17 CFR 240.17Ad-19](https://www.law.cornell.edu/cfr/text/17/240.17Ad-19)

### Inferences
**Accountability model for TrueScan Phase 2, assembled from the analogues above**
1. **Allocation per work order.** Each order is bound to a vendor, press and substrate (Scantrust) and is delivered as an encrypted, expiring, one-time file.
2. **File and plate hygiene.** The vendor attests file deletion and plate destruction (Scantrust).
3. **Per-code terminal state.** Each code ends as printed-good, rejected/misprint, voided (setup or waste), or unused-returned (Optel, ISO 22382 "unused or damaged").
4. **Reconciliation rule.** Allocated = good + rejected + void + unused. Any shortfall is treated as a potential leak and those codes are deactivated.
5. **Waste destruction record.** Itemised and witnessed (BEP/SEC model).
6. **Immutable audit log** of QC scans (Scantrust).
7. **Contractual liability** for out-of-tolerance codes (Scantrust).

**Vendor qualification tiers**
- Asking small converters for ISO 14298 / Intergraf certification is unrealistic. The criteria are confidential and the audits are heavy.
- TrueScan could reserve it as a "tier 1" vendor badge, and use its own lighter onboarding checklist for others.

### Gaps
- I found no public text of the ISO 14298 or ICR controls, such as specific requirements for code-file encryption, access control or waste counting. The standards are paywalled and the ICR is confidential.
- I found no public text of the ISO 22382 reconciliation clause.
- I found no source confirming an explicit "one-time download" rule at Scantrust or other CDP vendors; the delete-after-use guidance is the closest.
- I found no source on what file formats or encryption schemes (for example PGP or HSM-wrapped) secure printers use for code files.
- None of the Scantrust help pages could be fetched directly (403); all Scantrust details come from search summaries.

## Q5. Low-cost options for small printers (handheld verifier, smartphone grading, sampling) and trade-offs

### Takeaway
- **Smartphone apps.** These can do decode, duplicate and wrong-code checks, plus vendor-specific CDP quality scoring. Scantrust's phone-based Printer App with proof-sheet calibration shows this works commercially. However, I found no evidence that any smartphone app is an ISO/IEC 15426-2-conformant verifier, so phone "grades" are validation, not verification.
- **Handheld ISO verifiers** (Cognex, Keyence, Microscan/Omron) give auditable grades but read one code at a time.
- **Sampling vs 100%.** No source quantified the trade-off.

### Cited Findings
- Scantrust uses a phone-based Printer App plus a QC device for printer QC and calibration. QA scans are stored centrally as a record of print variation over time. (via search summary) — [Scantrust printing guideline](https://help.scantrust.com/hc/en-us/articles/11090717102620-Guideline-Printing-Scantrust-Secure-QR-Codes)
- I found no evidence that consumer smartphone apps are ISO 15426-certified verifiers. A low-authority Q&A page asserts that no smartphone app can grade reliably. (via search summary) — [Alibaba Electronics Q&A, verifier vs reader](https://electronics.alibaba.com/question/barcode-verifier-vs-reader-what-you-really-need) (low authority)
- Verification requires an instrument conforming to the relevant ISO standard; anything else is "validation". (via search summary) — [Automate.org tech paper](https://www.automate.org/tech-papers/understanding-machine-vision-verification-of-1d-and-2d-barcodes); [EMP Tech PDF](https://emptechgroup.com/wp-content/uploads/2022/01/Barcode-Verification-vs.-Validation.pdf)
- Commercial handheld and benchtop verifiers exist from Cognex (DataMan 475V) and others. — [Cognex barcode verifiers](https://go.cognex.com/am-barcode-verifiers-ppc-lp); [Cognex DM475V docs](https://docs.cognex.com/dmst_619/web/EN/DM475V_Manual/Content/Topics/DM475V/TruCheck/ISO_IEC15415.htm)

### Inferences
**A three-tier Phase 2 design follows from the evidence**
- **Tier A (all vendors):**
  - 100% data check where possible, through readback of the decoded payload against the allocation (duplicates and wrong codes).
  - Otherwise, a phone-app scan of a statistically defined sample per roll or sheet, plus first-off and last-off.
  - CDP scored against the template with TrueScan's own engine.
- **Tier B:** periodic ISO 15415 grade from a handheld verifier on sampled codes, for an auditable quality record.
- **Tier C (high-value brands, or vendors with inline cameras):** 100% inline camera inspection with reject marking.

**Trade-offs of sampling**
- Sampling cannot catch isolated duplicates, wrong codes, or single-code defects such as a nozzle dropout on a few labels.
- It is therefore weak on the "every code" objective unless backed by an end-of-run reconciliation, plus deactivating any code never seen at QC or later.
- A hybrid design is possible: codes not scanned at the printer stay "pending" and activate only on the first legitimate field scan or a distributor scan. This is a design idea, not sourced practice.

**Smartphone optics**
- Uncontrolled lighting and aperture mean phone-derived 15415-style metrics should be used for relative trend monitoring per vendor, not as absolute ISO grades.

### Gaps
- I found no published accuracy comparison between smartphone-based grading and ISO verifiers.
- I found no current pricing for handheld verifiers (for example Cognex DM475V, Keyence, Omron LVS) in this pass.
- I found no AQL or ISO 2859 sampling guidance specific to code printing.

## Q6. Aggregation (unit, case, pallet) and whether a brand-protection startup needs it in year 1

### Takeaway
Aggregation links units to cases (and cases to pallets via SSCC) in a parent-child hierarchy. Pharma uses it, and Optel calls it a common source of exceptions. It is a logistics and track-and-trace capability, not a print-accountability one. Nothing found suggests a brand-protection authentication product needs it in year 1.

### Cited Findings
- Optel: units are linked to the cases and pallets they are packed into, forming a parent-child hierarchy, with pallets identified by SSCC. Aggregation is a process step and "a common source of exceptions". Optel's regulatory overview does not present it as a universal mandate. — [Optel guide](https://www.optelgroup.com/en/blog/pharmaceutical-serialization-guide/)
- Contract Pharma notes that L5 can generate serials for "other packaging levels in the packaging hierarchy", which implies aggregation-ready serial schemes. (via search summary) — [Contract Pharma](https://www.contractpharma.com/contents/view_features/2021-03-01/serialization-level-5-solution)

### Inferences
- Year 1 can skip physical aggregation, which needs case-packing stations, cameras and the exception handling Optel warns about.
- Year 1 should still keep the data model aggregation-ready:
  - a `parent_id` field on code records;
  - work-order, roll and batch grouping, which already gives "batch-level aggregation" for recalls and diversion analysis.
- Roll or sheet-level grouping at the printer, for example code ranges per roll, gives most of the reconciliation value at near-zero cost.

### Gaps
- I found no source on DSCSA or EU FMD aggregation mandates in this pass. Whether aggregation is legally required in specific pharma markets was not verified.
- I found no source on aggregation adoption by non-pharma brand-protection vendors.
