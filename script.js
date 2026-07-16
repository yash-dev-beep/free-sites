const App = {
    state: {
        queue: [],
        activeDocId: null,
        processedCount: 0,
        averageConfidence: 0,
        currentPageIndex: 0,
        worker: null,
        isProcessing: false,
        theme: localStorage.getItem("ocr-theme") || "dark"
    },

    els: {},

    init() {
        this.cacheEls();
        this.bindEvents();
        this.applyTheme(this.state.theme);
        this.restoreSession();
        this.renderAll();
        this.initPdfJs();
    },

    cacheEls() {
        this.els = {
            fileInput: document.getElementById("fileInput"),
            browseBtn: document.getElementById("browseBtn"),
            dropZone: document.getElementById("dropZone"),
            processAllBtn: document.getElementById("processAllBtn"),
            clearSessionBtn: document.getElementById("clearSessionBtn"),
            queueList: document.getElementById("queueList"),
            historyList: document.getElementById("historyList"),
            queueCount: document.getElementById("queueCount"),
            processedCount: document.getElementById("processedCount"),
            avgConfidence: document.getElementById("avgConfidence"),
            documentSelect: document.getElementById("documentSelect"),
            pageIndicator: document.getElementById("pageIndicator"),
            prevPageBtn: document.getElementById("prevPageBtn"),
            nextPageBtn: document.getElementById("nextPageBtn"),
            previewContainer: document.getElementById("previewContainer"),
            wordCount: document.getElementById("wordCount"),
            charCount: document.getElementById("charCount"),
            pageCount: document.getElementById("pageCount"),
            confidenceScore: document.getElementById("confidenceScore"),
            plainTextOutput: document.getElementById("plainTextOutput"),
            jsonOutput: document.getElementById("jsonOutput"),
            structuredOutput: document.getElementById("structuredOutput"),
            themeToggle: document.getElementById("themeToggle"),
            themeLabel: document.getElementById("themeLabel"),
            ocrLanguage: document.getElementById("ocrLanguage"),
            psmMode: document.getElementById("psmMode"),
            detectTables: document.getElementById("detectTables"),
            detectStructure: document.getElementById("detectStructure"),
            detectRotation: document.getElementById("detectRotation"),
            toggleBoxes: document.getElementById("toggleBoxes"),
            toggleTables: document.getElementById("toggleTables"),
            toggleHeatmap: document.getElementById("toggleHeatmap"),
            toggleReadingOrder: document.getElementById("toggleReadingOrder")
        };
    },

    bindEvents() {
        this.els.browseBtn.addEventListener("click", () => this.els.fileInput.click());
        this.els.fileInput.addEventListener("change", (e) => this.handleFiles(e.target.files));
        this.els.processAllBtn.addEventListener("click", () => this.processQueue());
        this.els.clearSessionBtn.addEventListener("click", () => this.clearSession());
        this.els.documentSelect.addEventListener("change", (e) => {
            this.state.activeDocId = e.target.value || null;
            this.state.currentPageIndex = 0;
            this.renderAll();
            this.saveSession();
        });
        this.els.prevPageBtn.addEventListener("click", () => this.changePage(-1));
        this.els.nextPageBtn.addEventListener("click", () => this.changePage(1));
        this.els.themeToggle.addEventListener("click", () => {
            const next = this.state.theme === "dark" ? "light" : "dark";
            this.applyTheme(next);
        });

        document.querySelectorAll(".tab").forEach((tab) => {
            tab.addEventListener("click", () => this.switchTab(tab.dataset.tab));
        });

        document.querySelectorAll(".export-btn").forEach((btn) => {
            btn.addEventListener("click", () => this.exportDocument(btn.dataset.export));
        });

        ["dragenter", "dragover"].forEach((event) => {
            this.els.dropZone.addEventListener(event, (e) => {
                e.preventDefault();
                this.els.dropZone.classList.add("drag-over");
            });
        });

        ["dragleave", "drop"].forEach((event) => {
            this.els.dropZone.addEventListener(event, (e) => {
                e.preventDefault();
                this.els.dropZone.classList.remove("drag-over");
            });
        });

        this.els.dropZone.addEventListener("drop", (e) => this.handleFiles(e.dataTransfer.files));
        this.els.dropZone.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                this.els.fileInput.click();
            }
        });

        [
            this.els.toggleBoxes,
            this.els.toggleTables,
            this.els.toggleHeatmap,
            this.els.toggleReadingOrder
        ].forEach((el) => el.addEventListener("change", () => this.renderPreview()));
    },

    initPdfJs() {
        if (window.pdfjsLib) {
            window.pdfjsLib.GlobalWorkerOptions.workerSrc =
                "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.worker.min.mjs";
        }
    },

    applyTheme(theme) {
        this.state.theme = theme;
        document.documentElement.setAttribute("data-theme", theme);
        this.els.themeLabel.textContent = theme === "dark" ? "Light Mode" : "Dark Mode";
        localStorage.setItem("ocr-theme", theme);
    },

    async getWorker() {
        if (this.state.worker) return this.state.worker;

        const worker = await Tesseract.createWorker(this.els.ocrLanguage.value, 1, {
            logger: (m) => this.handleWorkerLog(m)
        });

        await worker.setParameters({
            tessedit_pageseg_mode: this.els.psmMode.value,
            preserve_interword_spaces: "1"
        });

        this.state.worker = worker;
        return worker;
    },

    handleWorkerLog(message) {
        const doc = this.getActiveProcessingDoc();
        if (!doc) return;

        if (message.status === "recognizing text" && typeof message.progress === "number") {
            doc.progress = Math.round(message.progress * 100);
            doc.status = "processing";
            this.renderQueue();
        }
    },

    getActiveProcessingDoc() {
        return this.state.queue.find((d) => d.status === "processing") || null;
    },

    async handleFiles(fileList) {
        const files = Array.from(fileList || []);
        if (!files.length) return;

        for (const file of files) {
            const ext = file.name.split(".").pop().toLowerCase();
            const type = file.type || "";

            const allowed = ["jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff", "pdf"];
            if (!allowed.includes(ext) && !type.startsWith("image/") && type !== "application/pdf") continue;

            const doc = {
                id: crypto.randomUUID(),
                name: file.name,
                file,
                size: file.size,
                type: type || ext,
                ext,
                status: "queued",
                progress: 0,
                retries: 0,
                createdAt: Date.now(),
                pages: [],
                results: null,
                error: null,
                stats: {
                    words: 0,
                    chars: 0,
                    pages: 0,
                    confidence: 0
                }
            };

            this.state.queue.push(doc);
            if (!this.state.activeDocId) this.state.activeDocId = doc.id;
        }

        this.renderAll();
        this.saveSession();
    },

    async processQueue() {
        if (this.state.isProcessing) return;
        this.state.isProcessing = true;

        for (const doc of this.state.queue) {
            if (doc.status === "done") continue;
            await this.processDocumentWithRetry(doc);
            this.renderAll();
            this.saveSession();
        }

        this.state.isProcessing = false;
    },

    async processDocumentWithRetry(doc) {
        const maxRetries = 2;
        while (doc.retries <= maxRetries && doc.status !== "done") {
            try {
                await this.processDocument(doc);
                doc.status = "done";
                doc.progress = 100;
                doc.error = null;
                this.state.processedCount = this.state.queue.filter((d) => d.status === "done").length;
                this.computeAverageConfidence();
            } catch (error) {
                doc.retries += 1;
                doc.error = error.message || "Processing failed";
                if (doc.retries > maxRetries) {
                    doc.status = "failed";
                } else {
                    doc.status = "queued";
                    doc.progress = 0;
                }
                this.renderQueue();
                this.saveSession();
            }
        }
    },

    async processDocument(doc) {
        doc.status = "processing";
        doc.progress = 1;
        this.renderQueue();

        doc.pages = [];
        doc.results = null;

        if (doc.ext === "pdf" || doc.type === "application/pdf") {
            await this.processPdf(doc);
        } else {
            await this.processImage(doc.file, doc, 1);
        }

        doc.results = this.buildDocumentResult(doc);
        doc.stats = this.computeDocStats(doc.results);
    },

    async processPdf(doc) {
        const bytes = await doc.file.arrayBuffer();
        const pdf = await window.pdfjsLib.getDocument({ data: bytes }).promise;
        const totalPages = pdf.numPages;

        for (let i = 1; i <= totalPages; i++) {
            const page = await pdf.getPage(i);
            const scale = 1.7;
            const viewport = page.getViewport({ scale });
            const canvas = document.createElement("canvas");
            const ctx = canvas.getContext("2d", { willReadFrequently: true });
            canvas.width = Math.floor(viewport.width);
            canvas.height = Math.floor(viewport.height);

            await page.render({ canvasContext: ctx, viewport }).promise;
            const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png", 1));
            await this.processImage(blob, doc, i, {
                width: canvas.width,
                height: canvas.height
            });

            canvas.width = 1;
            canvas.height = 1;
        }
    },

    async processImage(imageSource, doc, pageNumber, knownSize = null) {
        const worker = await this.getWorker();

        if (this.els.detectRotation.checked) {
            await worker.setParameters({ textord_tabfind_vertical_text: "1" });
        }

        const result = await worker.recognize(imageSource);
        const img = await this.loadImage(imageSource);

        const pageData = {
            pageNumber,
            width: knownSize?.width || img.naturalWidth || img.width,
            height: knownSize?.height || img.naturalHeight || img.height,
            imageUrl: await this.toDataUrl(imageSource),
            tesseract: result.data
        };

        pageData.structure = this.analyzePageStructure(pageData);
        doc.pages.push(pageData);

        doc.progress = Math.max(doc.progress, Math.round((doc.pages.length / Math.max(1, pageNumber)) * 100));
        this.renderQueue();
    },

    analyzePageStructure(pageData) {
        const data = pageData.tesseract;
        const words = (data.words || []).map((w, i) => ({
            id: `w-${i}`,
            text: w.text || "",
            confidence: w.confidence ?? 0,
            bbox: this.normalizeBBox(w.bbox),
            lineIndex: -1
        })).filter((w) => w.text.trim());

        const lines = (data.lines || []).map((line, i) => ({
            id: `l-${i}`,
            text: line.text?.trim() || "",
            confidence: line.confidence ?? 0,
            bbox: this.normalizeBBox(line.bbox),
            words: []
        })).filter((l) => l.text);

        for (const word of words) {
            let bestLine = null;
            let bestOverlap = 0;
            for (const line of lines) {
                const overlap = this.intersectionArea(word.bbox, line.bbox);
                if (overlap > bestOverlap) {
                    bestOverlap = overlap;
                    bestLine = line;
                }
            }
            if (bestLine) {
                bestLine.words.push(word);
            }
        }

        const blocks = this.buildBlocks(lines, pageData);
        const columns = this.detectColumns(blocks, pageData.width);
        const orderedBlocks = this.reconstructReadingOrder(blocks, columns);
        const headings = this.detectHeadings(orderedBlocks);
        const header = this.detectHeader(orderedBlocks, pageData.height);
        const footer = this.detectFooter(orderedBlocks, pageData.height);
        const tables = this.els.detectTables.checked ? this.detectTables(orderedBlocks) : [];
        const forms = this.detectForms(orderedBlocks);
        const signatures = this.detectSignatures(orderedBlocks);
        const corners = this.detectCornerContent(orderedBlocks, pageData.width, pageData.height);

        return {
            metadata: {
                pageNumber: pageData.pageNumber,
                width: pageData.width,
                height: pageData.height,
                rotationDetected: this.estimateRotation(data),
                confidence: this.average(lines.map((l) => l.confidence)),
                wordCount: words.length
            },
            lines,
            blocks: orderedBlocks,
            columns,
            header,
            footer,
            headings,
            tables,
            forms,
            signatures,
            corners
        };
    },

    buildBlocks(lines, pageData) {
        const sorted = [...lines].sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
        const blocks = [];
        let current = null;

        const avgLineHeight = this.average(sorted.map((l) => l.bbox.y1 - l.bbox.y0)) || 18;

        for (const line of sorted) {
            const isNewBlock = !current ||
                Math.abs(line.bbox.y0 - current.lastY) > avgLineHeight * 1.3 ||
                Math.abs(line.bbox.x0 - current.bbox.x0) > pageData.width * 0.18;

            if (isNewBlock) {
                current = {
                    id: `b-${blocks.length}`,
                    type: "paragraph",
                    lines: [],
                    text: "",
                    bbox: { ...line.bbox },
                    confidence: 0,
                    lastY: line.bbox.y1
                };
                blocks.push(current);
            }

            current.lines.push(line);
            current.text = current.lines.map((l) => l.text).join("\n");
            current.bbox = this.mergeBBoxes(current.bbox, line.bbox);
            current.confidence = this.average(current.lines.map((l) => l.confidence));
            current.lastY = line.bbox.y1;
        }

        blocks.forEach((block) => {
            delete block.lastY;
            block.type = this.classifyBlock(block, pageData);
        });

        return blocks;
    },

    classifyBlock(block, pageData) {
        const text = block.text.trim();
        const lineCount = block.lines.length;
        const width = block.bbox.x1 - block.bbox.x0;
        const pageWidth = pageData.width;

        const uppercaseRatio = text ? (text.replace(/[^A-Z]/g, "").length / Math.max(1, text.replace(/[^A-Za-z]/g, "").length)) : 0;
        const avgLineLength = this.average(block.lines.map((l) => l.text.length));

        if (/^(\d+[\.\)]\s+)?[A-Z][A-Z0-9\s\-:&]{3,}$/.test(text.replace(/\n/g, " ")) && lineCount <= 3) {
            return "heading";
        }
        if (uppercaseRatio > 0.7 && lineCount <= 2 && avgLineLength < 60) {
            return "heading";
        }
        if (this.looksLikeTable(block)) {
            return "table";
        }
        if (this.looksLikeForm(block)) {
            return "form";
        }
        if (width < pageWidth * 0.18 && text.length < 40) {
            return "label";
        }
        return "paragraph";
    },

    looksLikeTable(block) {
        const rows = block.lines.map((l) => l.text.trim());
        const score = rows.filter((r) =>
            /\s{3,}/.test(r) ||
            /(\|.+\|)|(\t)/.test(r) ||
            /(\d+\s+\d+\s+\d+)/.test(r)
        ).length;
        return rows.length >= 2 && score / rows.length > 0.45;
    },

    looksLikeForm(block) {
        const text = block.text;
        return /(:\s*$)|(\[\s?\])|(_{3,})|(name|date|address|email|phone|signature)/i.test(text);
    },

    detectColumns(blocks, pageWidth) {
        if (blocks.length < 2) return [{ index: 0, xStart: 0, xEnd: pageWidth, blocks: blocks.map((b) => b.id) }];

        const centers = blocks.map((b) => (b.bbox.x0 + b.bbox.x1) / 2).sort((a, b) => a - b);
        let split = null;

        for (let i = 1; i < centers.length; i++) {
            const gap = centers[i] - centers[i - 1];
            if (gap > pageWidth * 0.22) {
                split = (centers[i] + centers[i - 1]) / 2;
                break;
            }
        }

        if (!split) {
            return [{ index: 0, xStart: 0, xEnd: pageWidth, blocks: blocks.map((b) => b.id) }];
        }

        const left = blocks.filter((b) => ((b.bbox.x0 + b.bbox.x1) / 2) < split);
        const right = blocks.filter((b) => ((b.bbox.x0 + b.bbox.x1) / 2) >= split);

        return [
            { index: 0, xStart: 0, xEnd: split, blocks: left.map((b) => b.id) },
            { index: 1, xStart: split, xEnd: pageWidth, blocks: right.map((b) => b.id) }
        ];
    },

    reconstructReadingOrder(blocks, columns) {
        let ordered = [];
        if (columns.length === 1) {
            ordered = [...blocks].sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
        } else {
            for (const col of columns.sort((a, b) => a.xStart - b.xStart)) {
                const colBlocks = blocks
                    .filter((b) => col.blocks.includes(b.id))
                    .sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
                ordered.push(...colBlocks);
            }
        }
        return ordered.map((b, index) => ({ ...b, readingOrder: index + 1 }));
    },

    detectHeadings(blocks) {
        return blocks.filter((b) => b.type === "heading").map((b) => ({
            id: b.id,
            text: b.text.replace(/\n/g, " ").trim(),
            bbox: b.bbox,
            confidence: b.confidence
        }));
    },

    detectHeader(blocks, pageHeight) {
        return blocks.filter((b) => b.bbox.y0 < pageHeight * 0.12);
    },

    detectFooter(blocks, pageHeight) {
        return blocks.filter((b) => b.bbox.y1 > pageHeight * 0.88);
    },

    detectTables(blocks) {
        return blocks.filter((b) => b.type === "table").map((block) => {
            const rows = block.lines.map((line) => {
                const cells = line.text.split(/\s{2,}|\t|\|/).map((c) => c.trim()).filter(Boolean);
                return cells.length ? cells : [line.text.trim()];
            });

            const maxCols = Math.max(...rows.map((r) => r.length), 1);
            const normalizedRows = rows.map((row) => {
                const clone = [...row];
                while (clone.length < maxCols) clone.push("");
                return clone;
            });

            return {
                id: block.id,
                bbox: block.bbox,
                confidence: block.confidence,
                rows: normalizedRows,
                columns: maxCols,
                mergedCellsEstimated: false
            };
        });
    },

    detectForms(blocks) {
        return blocks.filter((b) => b.type === "form").map((b) => ({
            id: b.id,
            text: b.text,
            fields: b.text.split("\n").filter((line) => /:|_{3,}|\[\s?\]/.test(line)),
            bbox: b.bbox,
            confidence: b.confidence
        }));
    },

    detectSignatures(blocks) {
        return blocks.filter((b) => /signature/i.test(b.text) || /signed/i.test(b.text)).map((b) => ({
            id: b.id,
            text: b.text,
            bbox: b.bbox,
            confidence: b.confidence
        }));
    },

    detectCornerContent(blocks, pageWidth, pageHeight) {
        const regions = {
            topLeft: [],
            topRight: [],
            bottomLeft: [],
            bottomRight: []
        };

        blocks.forEach((b) => {
            const cx = (b.bbox.x0 + b.bbox.x1) / 2;
            const cy = (b.bbox.y0 + b.bbox.y1) / 2;
            const horizontal = cx < pageWidth / 2 ? "Left" : "Right";
            const vertical = cy < pageHeight / 2 ? "top" : "bottom";
            regions[`${vertical}${horizontal}`].push({ id: b.id, text: b.text, bbox: b.bbox });
        });

        return regions;
    },

    estimateRotation(data) {
        const angle = data.osd?.rotate ?? 0;
        return angle;
    },

    buildDocumentResult(doc) {
        const pages = doc.pages.map((page) => {
            const s = page.structure;
            return {
                metadata: s.metadata,
                header: s.header.map((b) => this.cleanBlockExport(b)),
                footer: s.footer.map((b) => this.cleanBlockExport(b)),
                headings: s.headings,
                paragraphs: s.blocks.filter((b) => b.type === "paragraph").map((b) => this.cleanBlockExport(b)),
                labels: s.blocks.filter((b) => b.type === "label").map((b) => this.cleanBlockExport(b)),
                tables: s.tables,
                forms: s.forms,
                signatures: s.signatures,
                columns: s.columns,
                cornerContent: s.corners,
                readingOrder: s.blocks.map((b) => ({
                    id: b.id,
                    order: b.readingOrder,
                    type: b.type,
                    text: b.text,
                    bbox: b.bbox,
                    confidence: b.confidence
                })),
                plainText: page.tesseract.text || ""
            };
        });

        return {
            document: {
                id: doc.id,
                name: doc.name,
                size: doc.size,
                type: doc.type,
                createdAt: doc.createdAt
            },
            pages
        };
    },

    cleanBlockExport(block) {
        return {
            id: block.id,
            type: block.type,
            text: block.text,
            bbox: block.bbox,
            confidence: block.confidence
        };
    },

    computeDocStats(result) {
        const text = result.pages.map((p) => p.plainText).join("\n");
        const words = (text.match(/\b[\w'-]+\b/g) || []).length;
        const chars = text.length;
        const pages = result.pages.length;
        const conf = this.average(result.pages.map((p) => p.metadata.confidence));
        return {
            words,
            chars,
            pages,
            confidence: conf
        };
    },

    computeAverageConfidence() {
        const doneDocs = this.state.queue.filter((d) => d.status === "done" && d.stats);
        this.state.averageConfidence = this.average(doneDocs.map((d) => d.stats.confidence));
    },

    changePage(direction) {
        const doc = this.getActiveDocument();
        if (!doc || !doc.pages.length) return;
        const max = doc.pages.length - 1;
        this.state.currentPageIndex = Math.max(0, Math.min(max, this.state.currentPageIndex + direction));
        this.renderPreview();
    },

    switchTab(tabName) {
        document.querySelectorAll(".tab").forEach((tab) => {
            const active = tab.dataset.tab === tabName;
            tab.classList.toggle("active", active);
            tab.setAttribute("aria-selected", String(active));
        });

        document.querySelectorAll(".tab-panel").forEach((panel) => {
            panel.classList.toggle("active", panel.dataset.panel === tabName);
        });
    },

    getActiveDocument() {
        return this.state.queue.find((d) => d.id === this.state.activeDocId) || null;
    },

    renderAll() {
        this.renderQueue();
        this.renderHistory();
        this.renderSelectors();
        this.renderStats();
        this.renderResults();
        this.renderPreview();
        this.renderTopMetrics();
    },

    renderTopMetrics() {
        this.els.queueCount.textContent = String(this.state.queue.length);
        this.els.processedCount.textContent = String(this.state.queue.filter((d) => d.status === "done").length);
        this.computeAverageConfidence();
        this.els.avgConfidence.textContent = `${Math.round(this.state.averageConfidence || 0)}%`;
    },

    renderQueue() {
        this.els.queueList.innerHTML = "";

        if (!this.state.queue.length) {
            this.els.queueList.innerHTML = `<div class="queue-item"><div class="item-meta">No files in queue.</div></div>`;
            return;
        }

        const frag = document.createDocumentFragment();
        for (const doc of this.state.queue) {
            const item = document.createElement("div");
            item.className = "queue-item";
            item.innerHTML = `
        <div class="item-row">
          <div class="item-name">${this.escapeHtml(doc.name)}</div>
          <span class="status-badge status-${doc.status}">${doc.status}</span>
        </div>
        <div class="item-meta">
          ${(doc.size / 1024 / 1024).toFixed(2)} MB · Retries: ${doc.retries}
          ${doc.error ? `· Error: ${this.escapeHtml(doc.error)}` : ""}
        </div>
        <div class="progress" aria-label="Processing progress">
          <div class="progress-bar" style="width:${doc.progress}%"></div>
        </div>
      `;
            item.addEventListener("click", () => {
                this.state.activeDocId = doc.id;
                this.state.currentPageIndex = 0;
                this.renderAll();
            });
            frag.appendChild(item);
        }

        this.els.queueList.appendChild(frag);
    },

    renderHistory() {
        const doneDocs = this.state.queue.filter((d) => d.status === "done" || d.status === "failed");
        this.els.historyList.innerHTML = "";

        if (!doneDocs.length) {
            this.els.historyList.innerHTML = `<div class="history-item"><div class="item-meta">No session history yet.</div></div>`;
            return;
        }

        const frag = document.createDocumentFragment();
        for (const doc of [...doneDocs].sort((a, b) => b.createdAt - a.createdAt)) {
            const item = document.createElement("div");
            item.className = "history-item";
            item.innerHTML = `
        <div class="item-row">
          <div class="item-name">${this.escapeHtml(doc.name)}</div>
          <span class="status-badge status-${doc.status}">${doc.status}</span>
        </div>
        <div class="item-meta">
          ${new Date(doc.createdAt).toLocaleString()} · Pages: ${doc.stats?.pages || 0}
          · Confidence: ${Math.round(doc.stats?.confidence || 0)}%
        </div>
      `;
            frag.appendChild(item);
        }
        this.els.historyList.appendChild(frag);
    },

    renderSelectors() {
        const current = this.state.activeDocId;
        this.els.documentSelect.innerHTML = "";

        const option = document.createElement("option");
        option.value = "";
        option.textContent = this.state.queue.length ? "Select document" : "No documents";
        this.els.documentSelect.appendChild(option);

        for (const doc of this.state.queue) {
            const opt = document.createElement("option");
            opt.value = doc.id;
            opt.textContent = doc.name;
            if (doc.id === current) opt.selected = true;
            this.els.documentSelect.appendChild(opt);
        }
    },

    renderStats() {
        const doc = this.getActiveDocument();
        const stats = doc?.stats || { words: 0, chars: 0, pages: 0, confidence: 0 };
        this.els.wordCount.textContent = String(stats.words || 0);
        this.els.charCount.textContent = String(stats.chars || 0);
        this.els.pageCount.textContent = String(stats.pages || 0);
        this.els.confidenceScore.textContent = `${Math.round(stats.confidence || 0)}%`;
    },

    renderResults() {
        const doc = this.getActiveDocument();
        this.els.plainTextOutput.value = "";
        this.els.jsonOutput.textContent = "";
        this.els.structuredOutput.innerHTML = "";

        if (!doc || !doc.results) {
            this.els.structuredOutput.innerHTML = `<div class="structured-block">No OCR result available.</div>`;
            return;
        }

        const fullText = doc.results.pages.map((p) => p.plainText).join("\n\n");
        this.els.plainTextOutput.value = fullText;
        this.els.jsonOutput.textContent = JSON.stringify(doc.results, null, 2);

        const frag = document.createDocumentFragment();

        doc.results.pages.forEach((page, pageIndex) => {
            const wrap = document.createElement("div");
            wrap.className = "structured-block";

            let tableHtml = "";
            if (page.tables.length) {
                tableHtml = page.tables.map((table, i) => `
          <div class="table-preview">
            <table>
              <tbody>
                ${table.rows.map(row => `<tr>${row.map(cell => `<td>${this.escapeHtml(cell)}</td>`).join("")}</tr>`).join("")}
              </tbody>
            </table>
          </div>
          <div class="block-meta">Table ${i + 1} · Columns: ${table.columns} · Confidence: ${Math.round(table.confidence)}%</div>
        `).join("<br>");
            }

            wrap.innerHTML = `
        <span class="block-label">Page ${pageIndex + 1}</span>
        <div class="block-meta">
          Rotation: ${page.metadata.rotationDetected || 0}° ·
          Confidence: ${Math.round(page.metadata.confidence || 0)}% ·
          Words: ${page.metadata.wordCount}
        </div>
        ${page.headings.length ? `<h4>Headings</h4><ul>${page.headings.map(h => `<li>${this.escapeHtml(h.text)}</li>`).join("")}</ul>` : ""}
        ${page.paragraphs.length ? `<h4>Paragraphs</h4>${page.paragraphs.slice(0, 8).map(p => `<p>${this.escapeHtml(p.text)}</p>`).join("")}` : ""}
        ${page.forms.length ? `<h4>Forms</h4><ul>${page.forms.flatMap(f => f.fields).map(field => `<li>${this.escapeHtml(field)}</li>`).join("")}</ul>` : ""}
        ${page.signatures.length ? `<h4>Signatures</h4><ul>${page.signatures.map(s => `<li>${this.escapeHtml(s.text)}</li>`).join("")}</ul>` : ""}
        ${page.tables.length ? `<h4>Tables</h4>${tableHtml}` : ""}
      `;
            frag.appendChild(wrap);
        });

        this.els.structuredOutput.appendChild(frag);
    },

    renderPreview() {
        const doc = this.getActiveDocument();
        this.els.previewContainer.innerHTML = "";

        if (!doc || !doc.pages.length) {
            this.els.previewContainer.innerHTML = `
        <div class="empty-state">
          <div><h4>No document selected</h4><p>Choose a processed document to inspect pages and overlays.</p></div>
        </div>`;
            this.els.pageIndicator.textContent = "Page 0 / 0";
            return;
        }

        const page = doc.pages[this.state.currentPageIndex] || doc.pages[0];
        this.els.pageIndicator.textContent = `Page ${this.state.currentPageIndex + 1} / ${doc.pages.length}`;

        const wrapper = document.createElement("div");
        wrapper.className = "preview-page";

        const img = document.createElement("img");
        img.src = page.imageUrl;
        img.alt = `${doc.name} page ${page.pageNumber}`;
        img.className = "preview-canvas";

        const overlay = document.createElement("div");
        overlay.className = "overlay-layer";

        img.onload = () => {
            const width = img.clientWidth;
            const height = img.clientHeight;
            overlay.style.width = `${width}px`;
            overlay.style.height = `${height}px`;
            wrapper.style.width = `${width}px`;

            const scaleX = width / page.width;
            const scaleY = height / page.height;

            const blocks = page.structure.blocks || [];

            if (this.els.toggleBoxes.checked) {
                blocks.forEach((block) => {
                    const box = document.createElement("div");
                    box.className = "overlay-box";
                    if (this.els.toggleHeatmap.checked) {
                        const conf = block.confidence || 0;
                        box.classList.add(conf < 55 ? "conf-heat-low" : conf < 80 ? "conf-heat-mid" : "conf-heat-high");
                    }
                    this.placeBox(box, block.bbox, scaleX, scaleY);
                    box.title = `${block.type} · ${Math.round(block.confidence || 0)}%`;
                    overlay.appendChild(box);
                });
            }

            if (this.els.toggleTables.checked) {
                (page.structure.tables || []).forEach((table) => {
                    const t = document.createElement("div");
                    t.className = "overlay-table-box";
                    this.placeBox(t, table.bbox, scaleX, scaleY);
                    t.title = `Table · ${Math.round(table.confidence || 0)}%`;
                    overlay.appendChild(t);
                });
            }

            if (this.els.toggleReadingOrder.checked) {
                blocks.forEach((block) => {
                    const badge = document.createElement("div");
                    badge.className = "overlay-order";
                    badge.textContent = String(block.readingOrder || "");
                    badge.style.left = `${block.bbox.x0 * scaleX}px`;
                    badge.style.top = `${block.bbox.y0 * scaleY}px`;
                    overlay.appendChild(badge);
                });
            }
        };

        wrapper.appendChild(img);
        wrapper.appendChild(overlay);
        this.els.previewContainer.appendChild(wrapper);
    },

    placeBox(el, bbox, scaleX, scaleY) {
        el.style.left = `${bbox.x0 * scaleX}px`;
        el.style.top = `${bbox.y0 * scaleY}px`;
        el.style.width = `${Math.max(2, (bbox.x1 - bbox.x0) * scaleX)}px`;
        el.style.height = `${Math.max(2, (bbox.y1 - bbox.y0) * scaleY)}px`;
    },

    async exportDocument(type) {
        const doc = this.getActiveDocument();
        if (!doc || !doc.results) return alert("Process a document first.");

        const baseName = doc.name.replace(/\.[^.]+$/, "");
        const result = doc.results;

        if (type === "txt") {
            const text = result.pages.map((p) => p.plainText).join("\n\n");
            this.downloadBlob(new Blob([text], { type: "text/plain;charset=utf-8" }), `${baseName}.txt`);
            return;
        }

        if (type === "csv") {
            const rows = [];
            result.pages.forEach((p, i) => {
                if (p.tables.length) {
                    p.tables.forEach((table, tIndex) => {
                        rows.push([`Page ${i + 1} Table ${tIndex + 1}`]);
                        table.rows.forEach((row) => rows.push(row));
                        rows.push([]);
                    });
                } else {
                    rows.push([`Page ${i + 1}`, p.plainText.replace(/\n/g, " ")]);
                }
            });
            const csv = rows.map((r) => r.map((cell) => `"${String(cell || "").replace(/"/g, '""')}"`).join(",")).join("\n");
            this.downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), `${baseName}.csv`);
            return;
        }

        if (type === "xlsx") {
            const wb = XLSX.utils.book_new();

            result.pages.forEach((p, i) => {
                if (p.tables.length) {
                    p.tables.forEach((table, tIndex) => {
                        const ws = XLSX.utils.aoa_to_sheet(table.rows);
                        XLSX.utils.book_append_sheet(wb, ws, `P${i + 1}T${tIndex + 1}`.slice(0, 31));
                    });
                } else {
                    const ws = XLSX.utils.aoa_to_sheet([["Page", "Text"], [i + 1, p.plainText]]);
                    XLSX.utils.book_append_sheet(wb, ws, `Page${i + 1}`.slice(0, 31));
                }
            });

            const array = XLSX.write(wb, { bookType: "xlsx", type: "array" });
            this.downloadBlob(new Blob([array], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${baseName}.xlsx`);
            return;
        }

        if (type === "docx") {
            const { Document, Packer, Paragraph, HeadingLevel, Table, TableRow, TableCell, TextRun } = window.docx;
            const sectionsChildren = [];

            sectionsChildren.push(new Paragraph({
                text: doc.name,
                heading: HeadingLevel.TITLE
            }));

            result.pages.forEach((p, i) => {
                sectionsChildren.push(new Paragraph({ text: `Page ${i + 1}`, heading: HeadingLevel.HEADING_1 }));
                p.headings.forEach((h) => sectionsChildren.push(new Paragraph({ text: h.text, heading: HeadingLevel.HEADING_2 })));
                p.paragraphs.forEach((para) => sectionsChildren.push(new Paragraph({ children: [new TextRun(para.text)] })));

                p.tables.forEach((table) => {
                    const docxTable = new Table({
                        rows: table.rows.map((row) => new TableRow({
                            children: row.map((cell) => new TableCell({
                                children: [new Paragraph(String(cell || ""))]
                            }))
                        }))
                    });
                    sectionsChildren.push(docxTable);
                    sectionsChildren.push(new Paragraph(""));
                });
            });

            const docxDoc = new Document({ sections: [{ children: sectionsChildren }] });
            const blob = await Packer.toBlob(docxDoc);
            saveAs(blob, `${baseName}.docx`);
            return;
        }

        if (type === "json") {
            this.downloadBlob(new Blob([JSON.stringify(result, null, 2)], { type: "application/json;charset=utf-8" }), `${baseName}.json`);
            return;
        }

        if (type === "pdf") {
            const html = this.buildSearchablePdfHtml(doc);
            this.downloadBlob(new Blob([html], { type: "text/html;charset=utf-8" }), `${baseName}-searchable-pdf.html`);
            alert("Browser-only searchable PDF generation is limited with the allowed libraries. A searchable HTML overlay export was created as a practical fallback.");
        }
    },

    buildSearchablePdfHtml(doc) {
        const pagesHtml = doc.pages.map((page) => {
            const textSpans = (page.tesseract.words || []).map((w) => {
                const b = this.normalizeBBox(w.bbox);
                return `<span style="
          position:absolute;
          left:${b.x0}px;
          top:${b.y0}px;
          width:${Math.max(1, b.x1 - b.x0)}px;
          height:${Math.max(1, b.y1 - b.y0)}px;
          color:transparent;
          user-select:text;
          white-space:pre;
          font-size:${Math.max(8, b.y1 - b.y0)}px;
        ">${this.escapeHtml(w.text || "")}</span>`;
            }).join("");

            return `
        <div style="position:relative; width:${page.width}px; height:${page.height}px; margin:0 auto 24px; page-break-after:always;">
          <img src="${page.imageUrl}" style="position:absolute; inset:0; width:100%; height:100%;" alt="" />
          <div style="position:absolute; inset:0;">${textSpans}</div>
        </div>
      `;
        }).join("");

        return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${this.escapeHtml(doc.name)}</title></head><body>${pagesHtml}</body></html>`;
    },

    normalizeBBox(bbox) {
        return {
            x0: bbox.x0 ?? bbox.left ?? 0,
            y0: bbox.y0 ?? bbox.top ?? 0,
            x1: bbox.x1 ?? bbox.right ?? 0,
            y1: bbox.y1 ?? bbox.bottom ?? 0
        };
    },

    mergeBBoxes(a, b) {
        return {
            x0: Math.min(a.x0, b.x0),
            y0: Math.min(a.y0, b.y0),
            x1: Math.max(a.x1, b.x1),
            y1: Math.max(a.y1, b.y1)
        };
    },

    intersectionArea(a, b) {
        const x = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
        const y = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
        return x * y;
    },

    average(arr) {
        const valid = arr.filter((n) => Number.isFinite(n));
        if (!valid.length) return 0;
        return valid.reduce((s, n) => s + n, 0) / valid.length;
    },

    async loadImage(source) {
        const url = typeof source === "string" ? source : URL.createObjectURL(source);
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
                if (typeof source !== "string") URL.revokeObjectURL(url);
                resolve(img);
            };
            img.onerror = reject;
            img.src = url;
        });
    },

    async toDataUrl(source) {
        if (typeof source === "string") return source;
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(source);
        });
    },

    downloadBlob(blob, filename) {
        saveAs(blob, filename);
    },

    clearSession() {
        if (!confirm("Clear queue and session history?")) return;
        this.state.queue = [];
        this.state.activeDocId = null;
        this.state.currentPageIndex = 0;
        this.state.processedCount = 0;
        this.state.averageConfidence = 0;
        localStorage.removeItem("ocr-session");
        this.renderAll();
    },

    saveSession() {
        const serializableQueue = this.state.queue.map((doc) => ({
            ...doc,
            file: null
        }));
        localStorage.setItem("ocr-session", JSON.stringify({
            queue: serializableQueue,
            activeDocId: this.state.activeDocId,
            processedCount: this.state.processedCount,
            averageConfidence: this.state.averageConfidence
        }));
    },

    restoreSession() {
        try {
            const raw = localStorage.getItem("ocr-session");
            if (!raw) return;
            const data = JSON.parse(raw);
            this.state.queue = Array.isArray(data.queue) ? data.queue : [];
            this.state.activeDocId = data.activeDocId || null;
            this.state.processedCount = data.processedCount || 0;
            this.state.averageConfidence = data.averageConfidence || 0;
        } catch {
            localStorage.removeItem("ocr-session");
        }
    },

    escapeHtml(str) {
        return String(str || "")
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;")
            .replaceAll("'", "&#39;");
    }
};

window.addEventListener("beforeunload", async () => {
    if (App.state.worker) {
        try {
            await App.state.worker.terminate();
        } catch { }
    }
});

window.addEventListener("DOMContentLoaded", () => App.init());