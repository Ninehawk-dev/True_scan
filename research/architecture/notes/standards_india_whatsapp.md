# Standards, Indian Regulations and WhatsApp Channel Rules for a Product-Authentication QR System in India (as of Dec 2026)

Research date: 2026-12-15. Scope: QR-based brand-protection platform for Indian FMCG, food, pharma, cosmetics and auto-parts brands. Primary sources were preferred. Some government pages (pib.gov.in, theprint.in) blocked automated fetches, so a few points rely on search-result snippets or secondary press. Those points are flagged.

---

## 1. GS1 Digital Link: URL structure, fit for brand protection, and Sunrise 2027

### Takeaway
A GS1 Digital Link URI puts the GTIN (AI 01) in the path, followed by key qualifiers in a fixed order: batch/lot (AI 10), then serial (AI 21, up to 20 characters). It runs on any domain the brand controls. Sunrise 2027 is an industry target, not a law: by end-2027, retail POS scanners should read GS1 2D codes (GS1 Digital Link QR or GS1 DataMatrix). GS1 India runs a national forum to drive this in India. GS1 itself says a serial number alone is not anti-counterfeiting. Its recommended add-on is digital signatures, which supports a hybrid design: GS1 Digital Link syntax with a high-entropy, unguessable serial and/or a signature.

### Cited Findings
**URI structure**
- The GS1 Digital Link URI syntax separates three kinds of data. Primary identification keys are things like GTIN and GLN. Key qualifiers are things like batch/lot and serial. Data attributes, such as expiry date, go in the query string. — [GS1 Digital Link URI Syntax (ref.gs1.org)](https://ref.gs1.org/standards/digital-link/uri-syntax/)
- Pattern for GTIN plus serial: `https://example.com/01/09524000059109/21/1234`. The serial number follows the AI `21` and can be up to 20 characters. — [GS1 Digital Link quick start guide](https://ref.gs1.org/docs/2024/digital-link-quick-start-guide)
- Batch plus serial example: `https://id.gs1.org/01/09312345678907/10/ABC123/21/456789A`. — [GS1 Digital Link URI Syntax](https://ref.gs1.org/standards/digital-link/uri-syntax/)
- The GTIN is expressed as 14 digits, padded with leading zeros. The syntax is meant to be encoded in a QR Code or a Data Matrix, and in NFC where applicable. — [GS1 Digital Link URI Syntax](https://ref.gs1.org/standards/digital-link/uri-syntax/)
- The current release is URI Syntax 1.7.0, dated 2026-08-06. Older releases (for example 1.2 from 2021) are still widely cited and are superseded. — [URI Syntax 1.7.0 PDF](https://ref.gs1.org/standards/digital-link/uri-syntax/1.7.0/GS1-Digital-Link-Standard-URI-Syntax-i1-7-r-2026-08-06.pdf); [archive](https://ref.gs1.org/standards/digital-link/uri-syntax/archive)
- In a GS1 Digital Link QR, the GS1 identifier sits in the link together with batch, expiry and manufacturing details, each tagged with its Application Identifier. GS1 India names pharma, food, cosmetics, retail and e-commerce as the main beneficiaries. — [GS1 India blog: GS1 QR code standards](https://www.gs1india.org/blog/how-to-register-and-use-gs1-qr-code-standards); [GS1 India QR code page](https://gs1india.org/qr-code)

**Brand protection: GS1 Digital Link versus an opaque token**
- GS1 publishes a Digital Signatures guideline (Release 1.0, ratified September 2024). It describes open-standard digital signatures for brand protection and anti-counterfeiting, so any party can check authenticity independently. It also covers high-capacity data carriers for serialisation and signatures. — [GS1 Digital Signatures standard](https://gs1.org/standards/gs1-digital-signatures/current-standard)
- GS1 also has an architecture finding on identification and data integrity/security, released February 2026. — [GS1 architecture: integrity and security](https://ref.gs1.org/architecture/findings/integrity-and-security)
- A trade article makes three points. Serialisation on its own is not a complete anti-counterfeiting solution. A serial number establishes identity but says little about the item's movement. Verification has to check that the serial was legitimately issued, matches the expected product, and is used in a way consistent with distribution records. — [Packaging Gateway: serialised packaging and the shift to 2D](https://www.packaging-gateway.com/features/serialised-packaging-and-the-shift-to-2d-barcodes/)
- Predictable serial schemes are a known weakness. Counterfeiters copy serial-number ranges after looking at a small batch of real product. This comes from patent prior-art discussion, not GS1 guidance. — [USPTO patent 9842231](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/9842231); [USPTO patent 10372944](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/10372944)
- Precedent for the hybrid model: a GS1 Australia case study (Nutura / Trust Codes) used a GS1 Digital Link QR that carried a unique item identity with cryptographically linked "Trust Codes". — [GS1 AU Nutura case study](https://www.gs1.org/sites/gs1/files/2021-10/gs1au-nutura-trust-codes-digital-link-case-study.pdf)
- GS1 also has an older anti-counterfeiting white paper. — [GS1 Anti-Counterfeiting White Paper](https://www.gs1.org/docs/GS1_Anti-Counterfeiting_White_Paper.pdf)

**Sunrise 2027**
- The target: by the end of 2027, all retail POS systems should be able to read and process a defined set of GS1-conformant 2D barcodes, alongside existing linear barcodes. The usual carriers are GS1 DataMatrix and QR codes using GS1 Digital Link. — [Keyence explainer](https://www.keyence.com/blog/gs1-sunrise-2027-explained-requirements-timeline-and-preparation.jsp); [GS1 2D in Retail guideline](https://ref.gs1.org/guidelines/2d-in-retail/)
- It is a retailer- and industry-driven initiative, not a legal mandate. — [Atlas RFID: What is Sunrise 2027](https://www.atlasrfidstore.com/rfid-insider/what-is-gs1s-sunrise-2027-who-is-affected-by-it/) (secondary source)
- Transition guidance: during the transition, products carry an EAN/UPC plus either a GS1 Digital Link QR or a GS1 DataMatrix. After the transition, any one of the three is enough. — [GS1 2D in Retail guideline](https://ref.gs1.org/guidelines/2d-in-retail/)
- GS1 has published a position paper on retailers migrating to a single 2D barcode for private-label goods. Release 2.0.0 is dated 2026-07-30. — [GS1 position paper r2.0.0](https://ref.gs1.org/docs/2025/single-2D-barcode-for-private-label-products/2.0.0/Retailer-migrate-single-2D-PosPaper-r2.0.0-a-2026-07-30)
- India: GS1 India's National Industry Forum for Retail (NIFR) brings FMCG manufacturers, retailers and marketplaces together for the move from 1D to 2D. Its stated ambition is "Ambition 2027: all major retail POS must accept 2D". The NIFR materials cite FSSAI QR labelling "in draft" as a driver. — [NIFR overview (GS1 India)](https://admin.gs1india.org/uploads/NIFR_Overview_v1_00a306e08f.pdf); [GS1 India retail page](https://www.gs1india.org/retail-and-online-marketplace)
- Industry bodies have issued a global endorsement statement for QR codes with GS1 standards. — [Global industry endorsement statement (GS1, 2024)](https://gs1.org/sites/gs1/files/2024-06/global-industry-endorsement-statement-qr-codes-with-gs1-standards.pdf)

### Inferences
- **Pros of GS1 Digital Link for a brand-protection QR:**
  - One code can serve consumer engagement, POS scanning after Sunrise 2027, and regulatory data, for example pharma batch and expiry.
  - Brands increasingly ask for it, and GS1 India is promoting it.
  - The resolver URL can sit on the platform's own domain.
- **Cons:**
  - It exposes the GTIN and batch in clear text, which reveals product and batch to anyone who scans.
  - A sequential or short AI 21 serial is guessable. Scrapers could enumerate it to harvest valid codes or test production volumes.
  - It needs a GS1 company prefix, owned by the brand.
- **Pros of an opaque random token:**
  - No information leaks.
  - Entropy is high, so guessing is infeasible.
  - It does not depend on GS1 membership.
- **Cons of an opaque token:**
  - POS scanners cannot read it as a product barcode.
  - It is not interoperable with other GS1 systems.
- **Recommended hybrid:**
  - Use GS1 Digital Link syntax on the platform's domain.
  - Make AI 21 a cryptographically random string of about 16 to 20 characters from the GS1 AI 82 character set, which is unguessable.
  - Optionally add a GS1 digital signature or an HMAC as a data attribute.
  - Keep an opaque-token mode for brands without GTINs, such as small D2C brands and auto-parts aftermarket sellers.
- **Consumer privacy:** the code itself carries no personal data. The privacy risk comes from what the resolver logs on each scan: IP address, location and phone number. DPDP rules apply to that data (see section 5).

### Gaps
- I found no GS1 text that explicitly recommends randomised serials or discusses privacy exposure from guessable serials in resolver URLs. I did not read the full Digital Signatures guideline or the 2026 integrity architecture document.
- I found no measured data on how far Indian retail POS has adopted 2D scanning.

---

## 2. India pharma: CDSCO QR mandates (APIs, Schedule H2) and DGFT iVEDA

### Takeaway
There are two domestic QR mandates under the Drugs Rules, 1945:
- **APIs:** G.S.R. 20(E), notified 18 January 2022, commonly cited as effective 1 January 2023.
- **Top 300 formulation brands (Schedule H2):** G.S.R. 823(E), notified 17 November 2022, effective 1 August 2023. The QR must carry eight particulars, including a "unique product identification code" that the manufacturer defines under its own SOP.

In June 2026 Schedule H2 was expanded:
- Vaccines, anti-cancer drugs and narcotic/psychotropic drugs from 1 July 2027.
- Antimicrobials from 1 July 2028.

DGFT's export track-and-trace system (iVEDA, formerly DAVA), with its serialisation, aggregation and upload duties, was **withdrawn with effect from 1 February 2025**. That rule is superseded.

### Cited Findings
**API QR (G.S.R. 20(E))**
- On 18 January 2022 the Drugs Rules were amended by G.S.R. 20(E). Every API (bulk drug) made or imported in India must carry a QR or barcode. — [CDSCO Guidance for Identification and Verification of Spurious Drugs](https://cdsco.gov.in/opencms/export/sites/CDSCO_WEB/Pdf-documents/Guidance-for-Identification-and-Verification-of-Spurious-Drugs.pdf) (from a search snippet; full PDF not read)
- The brief says the API mandate dates from January 2023. That is the effective date commonly reported; the notification itself is dated January 2022. I could not confirm the 1 January 2023 effective date from a primary source in this session.

**Top 300 brands (Schedule H2, G.S.R. 823(E))**
- G.S.R. 823(E) dated 17 November 2022 requires manufacturers of drug formulations in Schedule H2 to print or affix a barcode or QR code with these particulars:
  1. unique product identification code
  2. proper and generic name of the drug
  3. brand name
  4. name and address of the manufacturer
  5. batch number
  6. date of manufacturing
  7. date of expiry
  8. manufacturing licence number

  — [CDSCO FAQs on QR code, 21.07.2023](https://cdsco.gov.in/opencms/resources/UploadCDSCOWeb/2018/UploadPublic_NoticesFiles/Final%20FAQs%20on%20QR%20code%2021.07.2023.pdf)
- The rule came into force on 1 August 2023. It applies to any listed brand batch made on or after that date, wherever the manufacturing site is located. — [CDSCO FAQs](https://cdsco.gov.in/opencms/resources/UploadCDSCOWeb/2018/UploadPublic_NoticesFiles/Final%20FAQs%20on%20QR%20code%2021.07.2023.pdf)
- "The Unique Product Identification Code is to be decided by the manufacturer as per his own Standard Operating Procedure." No specific standard such as GS1 is mandated. — [CDSCO FAQs](https://cdsco.gov.in/opencms/resources/UploadCDSCOWeb/2018/UploadPublic_NoticesFiles/Final%20FAQs%20on%20QR%20code%2021.07.2023.pdf)
- The code goes on the primary packaging label. If space is inadequate, the secondary package label may be used. — [CDSCO FAQs](https://cdsco.gov.in/opencms/resources/UploadCDSCOWeb/2018/UploadPublic_NoticesFiles/Final%20FAQs%20on%20QR%20code%2021.07.2023.pdf)
- The rule covers indigenous and foreign manufacturers marketing in India. Other brands may adopt QR voluntarily. Imported products may be labelled in India with Licensing Authority permission. — [CDSCO FAQs](https://cdsco.gov.in/opencms/resources/UploadCDSCOWeb/2018/UploadPublic_NoticesFiles/Final%20FAQs%20on%20QR%20code%2021.07.2023.pdf)
- The list of 300 brands under Schedule H2 was reported by Medical Dialogues. — [Medical Dialogues](https://medicaldialogues.in/news/industry/pharma/union-health-ministry-notifies-300-drug-brands-under-schedule-h2-details-102657)

**June 2026 expansion**
- Vaccines, antimicrobials, anti-cancer drugs and narcotic/psychotropic drugs must carry a barcode or QR on the primary packaging label, or on the secondary label if space is short. — [News On AIR, 25 June 2026](https://newsonair.gov.in/health-ministry-expands-qr-code-based-track-and-trace-framework-for-medicines/)
- Vaccines, narcotic/psychotropic drugs and anti-cancer drugs are covered "from 1st July next year", which is 1 July 2027 given the June 2026 article date. Antimicrobials are covered from 1 July 2028. — [News On AIR](https://newsonair.gov.in/health-ministry-expands-qr-code-based-track-and-trace-framework-for-medicines/); also [PIB release 2277691](https://pib.gov.in/PressReleasePage.aspx?PRID=2277691) (blocked; seen only in search results)
- Coverage elsewhere in the press:
  - Onmanorama reports the notification as issued on 22 June 2026 and says the QR carries "nine key data elements". — [Onmanorama](https://www.onmanorama.com/upsc/current-affairs/2026/06/26/qr-codes-now-mandatory-for-vaccines-cancer-drugs.html) (not fetched; the nine elements are unverified)
  - Other press coverage: [Daily Pioneer](https://dailypioneer.com/india/qr-codes-made-mandatory-on-vaccines-antimicrobials-cancer-and-narcotic-drugs-to-curb-counterfeits); [BioSpectrum](https://www.biospectrumindia.com/public/news/22/28027/health-ministry-extends-qr-code-based-drug-product-identification-framework.html)
- Sources differ on whether the expansion covers all products in those categories or only some. Check the gazette.

**DGFT iVEDA (export track and trace)**
- The Commerce Ministry announced on 31 January 2025 that it had withdrawn the Track and Trace System provisions for pharma exports under the Foreign Trade Policy. — [PIB 2098042](https://pib.gov.in/PressReleasePage.aspx?PRID=2098042); [Business Standard](https://www.business-standard.com/pti-stories/national/comm-min-withdraws-rule-for-track-trace-system-for-export-of-drug-formulations-125013101423_1.html)
- The withdrawal took effect on 1 February 2025. — [WAM](https://www.wam.ae/en/article/bhytodf-india-withdraws-track-trace-system-for)
- The DGFT action withdrew Para 2.76 of the Handbook of Procedures. That ended mandatory DAVA/iVEDA uploads, DGFT serialisation obligations, and parent-child (aggregation) upload requirements. The stated aims were to remove duplication with MoHFW rules and reduce the compliance burden. — [TaxTMI analysis](https://www.taxtmi.com/article/detailed?id=16566); [Devdiscourse](https://www.devdiscourse.com/article/law-order/3247313-dgft-withdraws-track-and-trace-system-for-pharma-exports-aligns-with-mohfw-regulations)
- Before the withdrawal, iVEDA deadlines kept slipping. For example, the compliance date moved from 1 August 2023 to 1 February 2024. — [TraceLink India regulatory updates](https://www.tracelink.com/knowledge-base/regulatory-updates/india-regulatory-updates)
- A 2026 TaxTMI piece describes export traceability as having moved to a decentralised model. It now rests on health-regulator barcode rules, importing-country serialisation laws (such as US DSCSA and EU FMD), and GS1 standards. — [TaxTMI](https://www.taxtmi.com/article/detailed?id=16566)
- **Conflict:** a 2026 vendor blog still describes mandatory iVEDA uploads with primary, secondary and tertiary aggregation. This appears outdated given the official withdrawal. — [hello-pharma](https://hello-pharma.com/pharma-serialization/)
- Historical structure, now superseded: serialisation at primary, secondary and tertiary levels, with parent-child aggregation uploaded to iVEDA. — [hello-pharma](https://hello-pharma.com/?p=5707) (vendor source, historical)

### Inferences
- For pharma clients, the platform's QR or resolver can serve as the Schedule H2 carrier if it encodes or resolves to all eight particulars. The "unique product identification code" is left to the manufacturer's SOP, so a GS1 GTIN plus serial, or a platform-issued ID, are both acceptable under the FAQ.
- The rule does not require unit-level serialisation or a government verification portal. A batch-level code satisfies the letter of the law. Unit-level unique codes are value the platform adds beyond the mandate.
- The 2027–2028 expansion to vaccines, antimicrobials, oncology and NDPS drugs is a near-term sales window.
- Do not sell "iVEDA compliance". It is a dead rule as of February 2025. Export clients need DSCSA, EU FMD or other destination-market serialisation instead.

### Gaps
- I could not read the June 2026 gazette notification or the PIB release. The exact GSR number, whether the "nine data elements" differ from the original eight, and any portal requirement are all unverified.
- I did not verify the API QR particulars (manufacturer, batch, dates, etc.) or the 1 January 2023 effective date from primary text.

---

## 3. India food and other sectors: FSSAI, Legal Metrology, BIS HUID

### Takeaway
- **FSSAI:** I found no FSSAI rule requiring a QR on packaged-food labels. The 2025 QR directive covers display of the FBO licence (Food Safety Connect) at premises and on digital assets, not product labels. GS1 India material calls FSSAI QR labelling "in draft".
- **Legal Metrology:** QR codes may be used for certain mandatory declarations, but the 2022 rule was limited to electronic products.
- **BIS HUID:** a six-character alphanumeric, per-item code that consumers check in the BIS Care app. It is the closest Indian government model of unit-level authentication.

### Cited Findings
**FSSAI**
- By an order dated 25 July 2025, FSSAI told all food business operators to display their licence or registration copy, which carries a QR code for the Food Safety Connect app, in customer-visible places and on their digital assets such as websites and e-menus. — [Mondaq: Legal Metrology and Food Laws newsletter, Nov 2025](https://webiis08.mondaq.com/india/healthcare/1711422/legal-metrology-and-food-laws-newsletter-%7c-november-2025); [Khaitan Food Safety Bulletin, July 2025](https://www.khaitanco.com/sites/default/files/2025-07/Food%20Safety%20Bulletin%20-%20Issue%202%20-%2030%20July%202025.pdf)
- The Labelling and Display First Amendment Regulations, 2025 were gazetted on 8 August 2025 and come into force on 1 July 2026. They deal with coffee-chicory labelling, not QR codes. — [FSSAI gazette (coffee-chicory)](https://fssai.gov.in/upload/notifications/2025/08/689d8d163d422coffee%20chicory_gazette.pdf); [TaxGuru](https://taxguru.in/corporate-law/fssai-amends-food-labeling-regulations-coffee.html)
- FSSAI keeps a list of amendments and a consolidated text of the Labelling and Display Regulations (Version IX, 04.12.2026), which I did not read. — [FSSAI amendments page](https://fssai.gov.in/cms/amendment-fss-labelling-display.php); [Consolidated Labelling & Display v IX](https://www.fssai.gov.in/docs/food-law/regulations/Comp_Labelling_Display_Version_IX_04_12_2026.pdf)
- GS1 India's NIFR material lists "FSSAI QR labelling (draft)" as a driver for 2D adoption. — [NIFR overview](https://admin.gs1india.org/uploads/NIFR_Overview_v1_00a306e08f.pdf)

**Legal Metrology (Packaged Commodities) Rules, 2011**
- The Second Amendment Rules, 2022 took effect on 14 July 2022. They let electronic products give certain mandatory declarations through a QR code for one year, instead of on the package: manufacturer address, common name, size and dimensions, and customer care details. — [SCC Online](https://www.scconline.com/blog/post/2022/07/18/legal-metrology-packaged-commodities-second-amendment-rules-2022); [Consumer Affairs notification (QR Code)](https://consumeraffairs.nic.in/sites/default/files/uploads/legal-metrology-acts-rules/Notification%20-%20%20Legal%20Metrology%20(QR%20Code).pdf)
- A further QR amendment followed on 23 June 2023. It probably extended or made permanent the electronics QR provision, but I did not read it. — [Consumer Affairs: 2023.6.23 QR Code PCR amendment](https://consumeraffairs.nic.in/sites/default/files/uploads/legal-metrology-acts-rules/2023.6.23%20QR%20Code%20PCR%20amendment.pdf)
- A 2025 amendment exempts medical devices from Legal Metrology principal-display-panel declarations; the Medical Devices Rules 2017 govern them instead. — [Mondaq newsletter Nov 2025](https://webiis08.mondaq.com/india/healthcare/1711422/legal-metrology-and-food-laws-newsletter-%7c-november-2025)
- A 2024 consultation (comments due by 30 August 2024) proposed amending declaration rules for pre-packaged retail commodities. Its outcome was not found. — [Consumer Affairs notice, 2 Aug 2024](https://consumeraffairs.nic.in/sites/default/files/02-Aug-2024.pdf)

**BIS HUID**
- The HUID is a six-digit alphanumeric number, unique to each hallmarked item and traceable. Consumers check it with "Verify HUID" in the BIS Care app. — [BIS hallmarking FAQ](https://www.bis.gov.in/hallmarking-overview/hallmarking-faqs/hallmarking-faq); [BIS consumer protection](https://www.bis.gov.in/hallmarking-overview/consumer-protection/)
- For gold, only six-digit alphanumeric HUID hallmarks have been allowed since 1 April 2023. — [PIB 2198764](https://pib.gov.in/PressReleasePage.aspx?PRID=2198764) (search snippet; the page may be blocked)
- Silver hallmarking is voluntary. Silver articles hallmarked under BIS must carry a HUID from 1 September 2025. By August 2026 the system had 341 silver assaying and hallmarking centres across 102 districts. — [News On AIR, Aug 2026](https://newsonair.gov.in/bis-expands-hallmark-unique-identification-based-silver-hallmarking-ecosystem/); [Business Today](https://www.businesstoday.in/personal-finance/investment/story/silver-jewellery-gets-safer-govt-makes-huid-compulsory-for-hallmarked-silver-boosting-transparency-consumer-trust-505408-2025-12-06)

### Inferences
- For food, cosmetics and auto parts, I found no mandatory product-label QR. An authentication QR is voluntary but must not crowd out mandatory label text. Under Legal Metrology, only electronics may move declarations to a QR. Placing a QR on food or FMCG labels is a marketing and brand-protection choice.
- The HUID model is a useful pitch analogy and design reference:
  - a short per-item code
  - a central registry
  - a free consumer check app
  - a government-backed trust anchor

  A six-character alphanumeric HUID has about 2.2 billion combinations and is only secure because of registry checks. That reinforces the case for high-entropy codes in an open consumer-facing system.

### Gaps
- I did not read the 2023 Legal Metrology QR amendment, so I could not confirm the current status of the electronics QR provision.
- I found no FSSAI draft regulation text on QR codes on packaged-food labels.
- I found no cosmetics-specific rule (CDSCO Cosmetics Rules 2020) or auto-parts rule (for example a BIS or AIS mandate) on QR codes. These were not searched in depth.

---

## 4. DPDP Act 2023 and DPDP Rules 2025: consumer phone numbers, location and scan photos

### Takeaway
The DPDP Rules were notified in November 2025, with sources giving 13 or 14 November. Most operative duties apply after an 18-month transition, around May 2027:
- consent notices (Rule 3)
- security safeguards (Rule 6)
- breach notice (Rule 7)
- erasure (Rule 8)
- rights and grievances (Rule 14)

Breach notice goes to affected users without delay and to the Data Protection Board within 72 hours. Phone numbers, precise location and scan photos are all personal data, so a scan flow needs a clear itemised consent notice, purpose limitation and a deletion policy.

### Cited Findings
- **Notification date:** the Rules were notified under the DPDP Act 2023. Sources disagree on the day. The Leaflet and Mondaq give 13 November 2025, and PIB coverage gives 14 November 2025. — [The Leaflet](https://theleaflet.in/amp/story/explainer/indias-new-digital-personal-data-protection-rules-2025-a-detailed-reading); [Mondaq](https://www.mondaq.com/india/data-protection/1708164/digital-personal-data-protection-rules-2025-notified); [PIB backgrounder](https://pib.gov.in/PressReleasePage.aspx?PRID=2190655); [PIB PDF](https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc20251117695301.pdf)
- **Phased commencement:** Rules 1, 2 and 17–21 apply immediately. Rule 4 (consent manager registration) applies after one year. Rules 3, 5–16 and 22–23 apply after 18 months. — [The Leaflet](https://theleaflet.in/amp/story/explainer/indias-new-digital-personal-data-protection-rules-2025-a-detailed-reading); [Khaitan ERGO](https://www.khaitanco.com/sites/default/files/2025-11/ERGO%20-%20Digital%20Personal%20%20Data%20Protection%20Rules%20-%2015%20November%202025.pdf)
- **Consent notice (Rule 3):** the notice must include all of the following. — [The Leaflet](https://theleaflet.in/amp/story/explainer/indias-new-digital-personal-data-protection-rules-2025-a-detailed-reading)
  - an itemised description of the personal data and the specific purposes
  - a description of the goods or services the processing enables
  - a direct link to withdraw consent, which must be as easy as giving consent
  - how to exercise rights and complain to the Board
- **Security (Rule 6):** the safeguards required are: — [The Leaflet](https://theleaflet.in/amp/story/explainer/indias-new-digital-personal-data-protection-rules-2025-a-detailed-reading)
  - encryption, obfuscation or tokenisation
  - access controls
  - logging and monitoring
  - contractual safeguards with processors
  - logs and backups kept for at least one year unless another law requires longer
- **Breach (Rule 7):** affected Data Principals must be told promptly, "in a concise, clear and plain manner", covering the nature, timing, consequences, mitigation and contact details. The Board gets a detailed report within 72 hours of the fiduciary becoming aware, and may extend this on request with reasons. There is no exemption for minor breaches. — [The Leaflet](https://theleaflet.in/amp/story/explainer/indias-new-digital-personal-data-protection-rules-2025-a-detailed-reading)
- **Conflicting secondary source on timing:** one search summary said the Rules set no specific timeline for telling Data Principals. That is consistent with "without delay", and the 72-hour limit applies to the Board report. — [Legal500](https://www.legal500.com/intelligence/india/privacy/a-closer-look-at-the-dpdp-rules-2025)
- **Erasure and retention (Rule 8 / Third Schedule):** the fixed periods apply only to listed classes: large e-commerce, online gaming and social media intermediaries. For them, data is erased three years after the user's last interaction, or three years after the Rules commence if later, with 48 hours' notice before erasure. Processing logs and traffic data are kept for at least one year. — [The Leaflet](https://theleaflet.in/amp/story/explainer/indias-new-digital-personal-data-protection-rules-2025-a-detailed-reading); [SCC Online](https://www.scconline.com/blog/post/2025/12/26/digital-personal-data-protection-rules-2025-key-highlights/)
- **Rights and grievances (Rules 9 and 14):** the fiduciary must publish DPO or contact details and publish how users make rights requests. Grievances must be resolved within 90 days. Users can nominate representatives. — [The Leaflet](https://theleaflet.in/amp/story/explainer/indias-new-digital-personal-data-protection-rules-2025-a-detailed-reading)
- **Significant Data Fiduciaries (Rule 13):** they must run an annual DPIA and audit, and do due diligence on algorithms. — [The Leaflet](https://theleaflet.in/amp/story/explainer/indias-new-digital-personal-data-protection-rules-2025-a-detailed-reading)
- **Consent managers:** they must be Indian companies with a minimum net worth of ₹2 crore. — [Baker Botts](https://ourtake.bakerbotts.com/post/102lund/india-notifies-final-rules-for-digital-data-protection-act) (per a search summary)
- **Penalties:** the Act's penalty schedule caps fines at ₹250 crore per instance for failing to take reasonable security safeguards. This comes from general knowledge and was not verified in this session; The Leaflet calls the penalties "relatively modest" next to the GDPR. — [The Leaflet](https://theleaflet.in/amp/story/explainer/indias-new-digital-personal-data-protection-rules-2025-a-detailed-reading)

### Inferences
- **Roles:**
  - When the platform verifies scans on behalf of a brand, the brand is most likely the Data Fiduciary and the platform its Data Processor. That needs a processing contract and Rule 6 contractual safeguards.
  - If the platform keeps its own consumer profiles, for example a cross-brand scan history or WhatsApp contacts used for its own analytics, it becomes a Fiduciary in its own right.
- **Data minimisation for the scan flow:**
  - Collect phone numbers only when needed, for example for WhatsApp or a reward.
  - Store coarse location (city or PIN code) by default. Take precise GPS only with an explicit purpose such as counterfeit-hotspot mapping, stated in the notice.
  - Treat scan photos as personal data: they may show faces, homes or metadata. Strip EXIF data and set a short retention period.
- **Retention:** the fixed three-year erasure rule probably does not apply to an authentication platform unless it falls in a Third Schedule class. Purpose limitation still requires deletion once the purpose is served. Keep access and processing logs for at least one year.
- **Deadline:** around May 2027 for full compliance (18 months from November 2025). The 72-hour Board report requires an incident-response runbook.
- **WhatsApp:** consent obtained in a WhatsApp chat can satisfy notice requirements if the first reply carries the itemised notice and a link.

### Gaps
- I did not read the official Gazette text. Rule numbers and timelines come from law-firm and press summaries that agree with each other.
- I found no guidance on whether a WhatsApp phone number collected only to reply counts as processing that needs separate consent, beyond the general Rule 3 requirements.

---

## 5. WhatsApp Business Platform (Cloud API): pricing, 24-hour window, inbound images, webhooks, wa.me links, Indian precedents

### Takeaway
- Since 1 July 2025 Meta bills per delivered message, not per conversation. User-initiated chats, such as a consumer tapping a wa.me link on a pack QR, open a 24-hour customer service window. Inside it, free-form service replies can be sent.
- From 1 October 2026, service messages are free only for the first 1,000 per month per business phone number. Utility templates sent inside the window, which were free from July 2025 to September 2026, are now billable.
- Indicative India rates, from third-party sources and excluding 18% GST:
  - marketing about ₹0.86 per message
  - utility and authentication about ₹0.115 per message
  - service about ₹0.115 per message after the free tier
- Inbound images arrive as media IDs. They must be downloaded with an access token within 7 days, using a media URL that expires after 5 minutes.

### Cited Findings
**Pricing model (official)**
- From 1 July 2025 Meta charges per delivered message, by category (marketing, utility, authentication, service) and by the recipient's country code. Messages from users are free. Conversation-based pricing is deprecated. — [Meta: WhatsApp pricing](https://developers.facebook.com/docs/whatsapp/pricing/)
- Template messages (marketing, utility, authentication) can be sent at any time. Non-template messages (service, and from 1 July 2026 Meta Business Agent) can only be sent inside an open 24-hour customer service window. — [Meta pricing](https://developers.facebook.com/docs/whatsapp/pricing/)
- **Utility in the window:** free from 1 July 2025, billable from 1 October 2026. The status-webhook pricing category changed from `free_customer_service` to `regular`. — [Meta pricing](https://developers.facebook.com/docs/whatsapp/pricing/)
- **Service messages from 1 October 2026:** each business phone number gets 1,000 free service messages a month, which do not roll over. Without a payment method on file, service messages stop once the free tier is used. Eligible government and non-profit organisations keep free service messages through 31 December 2027. — [Meta pricing](https://developers.facebook.com/docs/whatsapp/pricing/)
- **Customer service window:** it opens when a user messages or calls the business, lasts 24 hours, and resets with each new user message. Businesses may only message users who have opted in. — [Meta pricing](https://developers.facebook.com/docs/whatsapp/pricing/)
- **Free entry point:** this applies only to Click-to-WhatsApp ads, not QR or wa.me links. It opens a window of up to 7 days in which replies are free. — [Meta pricing](https://developers.facebook.com/docs/whatsapp/pricing/)
- **Volume tiers:** these apply only to utility and authentication, per market, aggregated across the business portfolio, and reset monthly. — [Meta pricing](https://developers.facebook.com/docs/whatsapp/pricing/)
- **India-specific changes:**
  - Marketing rate increase on 1 January 2026.
  - Authentication-international rate increase on 1 April 2026.
  - INR billing must be adopted by 31 December 2026, or non-INR messages stop being delivered from 1 January 2027.
  - From 1 January 2027, USD rates for India fall and INR rates stay the same.

  — [Meta pricing](https://developers.facebook.com/docs/whatsapp/pricing/)

**Indicative India rates (secondary sources; Meta's rate-card CSV not fetched)**
- Marketing ₹0.8631 per delivered message. Utility and authentication ₹0.115. Add 18% GST. Service ₹0.115 after the first 1,000 free per month from 1 October 2026. — [MyOperator](https://myoperator.com/blog/whatsapp-business-api-pricing-india-2026); [ChatMitra](https://chatmitra.com/blog/whatsapp-business-cost-per-message/); [CloudFigma (Oct 2026)](https://pulse.cloudfigma.com/guides/whatsapp-business-api-pricing-india)
- **Conflict:** some vendors round these to ₹0.88 for marketing or ₹0.12–0.13 for utility. Sources also differ on whether the ₹0.8631 marketing rate dates from January 2026 or July 2026. — [digitaltoolbox.in](https://digitaltoolbox.in/blog/whatsapp-business-api-pricing-india/); [voxvalley](https://voxvalley.com/whatsapp-business-api-pricing-india.html)
- **Older, superseded model:** conversation-based pricing (24-hour conversations by category) applied before 1 July 2025. — [Meta pricing](https://developers.facebook.com/docs/whatsapp/pricing/)

**Receiving images**
- Incoming image messages carry a media ID. Calling `GET /{MEDIA_ID}` returns a URL, which "expire[s] after 5 minutes". The download request must include the access token. — [Meta: Cloud API media reference](https://developers.facebook.com/docs/whatsapp/cloud-api/reference/media/)
- Inbound webhook media IDs expire after 7 days. — [Meta: media reference](https://developers.facebook.com/docs/whatsapp/cloud-api/reference/media/)
- Supported image types are JPEG, PNG and static WebP, each up to 5 MB, in 8-bit RGB or RGBA. — [Meta: media reference](https://developers.facebook.com/docs/whatsapp/cloud-api/reference/media/)

**Webhook security**
- Verification handshake: Meta sends a `GET` with `hub.mode=subscribe`, `hub.challenge` and `hub.verify_token`. The endpoint checks the token and echoes the challenge. — [Meta: Webhooks getting started](https://developers.facebook.com/docs/graph-api/webhooks/getting-started)
- Payload integrity: each `POST` carries `X-Hub-Signature-256: sha256=<sig>`, a SHA256 signature of the payload computed with the App Secret. The receiver recomputes it and compares. Meta says: "You don't have to validate the payload, but you should." — [Meta: Webhooks getting started](https://developers.facebook.com/docs/graph-api/webhooks/getting-started)

**Click-to-chat (wa.me) links with pre-filled text**
- The format is `https://wa.me/<number>?text=<urlencodedtext>`. The number is in full international format, digits only, with no `+`, spaces or dashes. The pre-filled text appears in the chat input, and the user still has to press send. A message-only variant, `https://wa.me/?text=...`, lets the user pick any contact. — [WhatsApp FAQ: How to use click to chat](https://whatsapp.com/faq/en/general/26000030); [WhatsApp FAQ 5913398998672934](https://faq.whatsapp.com/5913398998672934/)

**Indian brands already doing WhatsApp-based verification**
- I found no named Indian brand with documented WhatsApp verification in reliable sources.
- Vendors do market it. Acviss describes WhatsApp product authentication "with no app", using a per-unit identity. This is vendor marketing and unverified. — [Acviss blog](https://acviss.com/whatsapp-product-authentication-how-a-shopper-verifies-a-genuine-product-with-no-app/)
- Other Indian authentication players are app or label based rather than WhatsApp based: LAMiCheck, Checko (Ennoventure) and DigiTathya. — [ThePrint/ANI: LAMI](https://theprint.in/ani-press-releases/lami-unveils-tool-that-helps-consumers-instantly-spot-fake-products-and-directs-them-to-genuine-manufacturers/1819390); [ETV Bharat: Checko](https://www.etvbharat.com/en/!technology/checko-3d-signature-tech-turns-smartphones-into-weapons-against-fake-products-enn25071201821); [Business Today: DigiTathya](https://www.businesstoday.in/amp/impact-feature/story/the-qr-innovation-by-digitathya-is-transforming-product-verification-496099-2025-09-29)
- Meta's business verification badge (blue tick / Meta Verified) authenticates the business account, not the product. It is relevant for anti-phishing: consumers should see that the verification number is the brand's verified account. — [Inc42](https://inc42.com/buzz/whatsapp-rolls-out-meta-verified-for-small-businesses-in-india/)

### Inferences
- **Scan-to-WhatsApp flow:**
  1. The pack QR encodes `https://wa.me/91XXXXXXXXXX?text=VERIFY%20<token>`.
  2. The user sends the message, which opens a free 24-hour window.
  3. The platform replies with free-form service messages giving the result, and can ask for a photo.
- **Cost:** at India rates from October 2026, each verification exchange costs nothing within 1,000 service messages per number per month, then about ₹0.115 per reply message plus GST. Template follow-ups outside the window, such as warranty or recall notices, cost utility rates (about ₹0.115) or marketing rates (about ₹0.86).
- **Security risks of wa.me links:**
  - The pre-filled token is visible and editable by the user, and anyone can forward or copy it.
  - Verification must be server-side, single-use or rate-limited per token, with anomaly detection (the same token from many phone numbers or regions is a sign of cloning).
  - Opaque high-entropy tokens fit this flow better than readable GTIN and serial strings.
- **Operational requirements:**
  - Download inbound photos within 5 minutes of fetching the URL and within 7 days of receipt.
  - Validate `X-Hub-Signature-256` with a constant-time comparison.
  - Store photos under a DPDP retention policy.
- **Billing:** must move to INR before 1 January 2027.

### Gaps
- I did not fetch Meta's official India rate card, so the exact ₹ figures come from third-party sources.
- I did not retrieve WhatsApp Business Messaging Policy wording on product-authentication use cases or on limits for pre-filled text. I found no evidence of a restriction.
- I found no verified case study of an Indian brand running WhatsApp verification.

---

## 6. Indian anti-counterfeit initiatives: ASPA and related standards

### Takeaway
ASPA (Authentication Solution Providers' Association) is the main Indian industry body for authentication vendors. It started in 1998 as the Hologram Manufacturers Association and was renamed in 2014. It publishes counterfeiting reports with CRISIL and runs events and campaigns. I found no evidence in this session of a formal ASPA standard or certification for digital QR authentication, or of any link between ASPA and ISO 22383.

### Cited Findings
- ASPA was founded in 1998 as the Hologram Manufacturers Association of India and relaunched as ASPA in 2014 to reflect its members' broader range of authentication products. It works with IHMA, CIB and Interpol. — [eGov Magazine](https://egov.eletsonline.com/2014/10/homai-re-launches-as-authentication-solution-providers-association/)
- Ankit Gupta of Holostik India was elected ASPA president for 2025–2027 at the September 2025 AGM. A 2025 article cites about 92 member companies. — [PrintWeek India tag page](https://www.printweek.in/tag/authentication-solution-providers-association-aspa/12832) (per a search summary)
- ASPA and CRISIL's "State of Counterfeiting in India 2025" report, covering pharma, FMCG and agriculture, was due for release at TAF Connect 2026 in Mumbai on 16 March 2026. — [PrintWeek](https://www.printweek.in/news/aspa-to-unveil-state-of-counterfeiting-report-61720); [Autocar Pro](https://www.autocarpro.in/news/aspa-and-crisil-to-release-counterfeiting-report-at-mumbai-conference-131163)
- Counterfeiting cost the Indian economy about ₹1 trillion in 2021, according to an ASPA report cited by INTA. — [INTA](https://www.inta.org/?p=56260)
- ASPA also runs World Anti-Counterfeiting Day initiatives and exhibitions. — [CXOToday](https://cxotoday.com/press-release/aspa-marks-world-anti-counterfeiting-day-with-major-industry-initiative/); [PrintWeek: PackPlus](https://www.printweek.in/news/aspa-showcases-multi-sectoral-anti-counterfeiting-solutions-at-packplus--60841?amp=1)
- Government-backed authentication or traceability schemes relevant as models or integrations:
  - CDSCO Schedule H2 QR (section 2)
  - BIS HUID and the BIS Care app (section 3)
  - the FSSAI Food Safety Connect licence QR (section 3)
  - GS1 India's NIFR 2D migration forum (section 1)

### Inferences
- ASPA membership gives a startup credibility and access to brand buyers, and is mostly made up of hologram and label vendors. Its reports supply useful market-size figures for pitches.
- The relevant international standards are ISO 22383 (performance criteria for authentication solutions) and ISO 12931. These come from general knowledge and were not verified in this session.

### Gaps
- I could not reach aspaglobal.com. Membership criteria, fees, and any ASPA code of practice or certification for QR or digital authentication were not verified.
- I did not find whether the March 2026 ASPA–CRISIL report was published, or what it found.
- I found no 2025–2026 government scheme such as a DPIIT or MeitY anti-counterfeit startup grant aimed at authentication startups.
