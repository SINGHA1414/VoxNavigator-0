// --- 1. SETTINGS & STATE ---
let isListening = false;  
let isReading = false;    
let speechRate = 1.0;     
let recognition;
let synth = window.speechSynthesis;

// Navigation
let elementsList = [];        
let currentIndex = 0;         
let sentences = [];           
let currentSentenceIndex = 0; 
let currentElement = null;

// --- 2. COMMAND DICTIONARY ---
const INTENTS = {
  STOP: ["stop", "pause", "quiet", "shut up", "wait", "cancel", "stop reading", "fuck you"],
  NEXT_PARAGRAPH: ["upcoming paragraph", "next paragraph", "read next paragraph", "read upcoming", "skip paragraph", "next block"],
  PREV_PARAGRAPH: ["previous paragraph", "read previous paragraph", "last paragraph", "go back paragraph", "previous block"],
  NEXT_SENTENCE: ["next line", "change line", "next sentence", "skip line", "continue"],
  REPEAT_SENTENCE: ["repeat", "say again", "read that again", "repeat sentence"],
  FASTER: ["faster", "speed up", "read fast", "too slow"],
  SLOWER: ["slower", "slow down", "read slow", "too fast"],
  START: ["read", "start", "begin", "resume"]
};

// --- 3. INJECT VISUAL STYLES ---
const styleSheet = document.createElement("style");
styleSheet.textContent = `
  .vox-current { 
    border-left: 5px solid #2563eb !important; 
    background-color: #eff6ff !important;
    position: relative;
  }
  .vox-current::before {
    content: "🔊 READING NOW";
    color: #2563eb; font-weight: bold; font-size: 12px; font-family: sans-serif;
    display: block; margin-bottom: 5px;
  }
  .vox-next { 
    border-left: 5px solid #22c55e !important; 
    opacity: 0.8;
  }
  .vox-next::before {
    content: "⬇️ UPCOMING";
    color: #22c55e; font-weight: bold; font-size: 12px; font-family: sans-serif;
    display: block; margin-bottom: 5px;
  }
  .vox-prev { 
    border-left: 5px solid #9ca3af !important; 
    opacity: 0.6;
  }
  .vox-prev::before {
    content: "⬆️ PREVIOUS";
    color: #9ca3af; font-weight: bold; font-size: 12px; font-family: sans-serif;
    display: block; margin-bottom: 5px;
  }
`;
document.head.appendChild(styleSheet);


// --- 4. UI SETUP ---
const btn = document.createElement("button");
btn.innerHTML = "🎙️";
Object.assign(btn.style, {
  position: "fixed", bottom: "20px", right: "20px", zIndex: "999999",
  fontSize: "30px", width: "60px", height: "60px", borderRadius: "50%",
  backgroundColor: "#2563eb", border: "none", cursor: "pointer", color: "white",
  boxShadow: "0 4px 12px rgba(0,0,0,0.3)"
});
btn.onclick = handleButtonClick;
document.body.appendChild(btn);

const statusBox = document.createElement("div");
Object.assign(statusBox.style, {
  position: "fixed", bottom: "90px", right: "20px", zIndex: "999999",
  backgroundColor: "rgba(0,0,0,0.8)", color: "white", padding: "10px",
  borderRadius: "8px", fontFamily: "Arial", fontSize: "14px", display: "none"
});
document.body.appendChild(statusBox);

function showStatus(text) {
  statusBox.innerText = text;
  statusBox.style.display = "block";
  setTimeout(() => { statusBox.style.display = "none"; }, 3000);
}

// --- 5. SMART SCANNER ---
function scanPage() {
  const prioritySelectors = ["#bodyContent", "article", "main", ".content", "#content", "body"];
  let container = document.body;

  for (const selector of prioritySelectors) {
    const found = document.querySelector(selector);
    if (found) {
      container = found;
      break;
    }
  }

  const rawElements = container.querySelectorAll("h1, h2, h3, p, li");
  let cleanList = Array.from(rawElements).filter(el => {
    return el.innerText.length > 25 && el.offsetParent !== null;
  });

  cleanList.sort((a, b) => {
    return a.getBoundingClientRect().top - b.getBoundingClientRect().top;
  });

  elementsList = cleanList;
  showStatus(`Ready. Found ${elementsList.length} blocks.`);
}

function updateVisualBadges() {
  elementsList.forEach(el => {
    el.classList.remove("vox-current", "vox-next", "vox-prev");
    if (!el.classList.contains("vox-current")) el.style.backgroundColor = ""; 
  });
  if (elementsList[currentIndex]) elementsList[currentIndex].classList.add("vox-current");
  if (elementsList[currentIndex + 1]) elementsList[currentIndex + 1].classList.add("vox-next");
  if (elementsList[currentIndex - 1]) elementsList[currentIndex - 1].classList.add("vox-prev");
}

// --- 5b. SENTENCE HIGHLIGHTING (TreeWalker + Range API) ---
function highlightSentence(element, sentenceText) {
  clearSentenceHighlight();
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let node;
  let accumulated = "";
  let nodes = [];

  while (node = walker.nextNode()) {
    nodes.push({ node, start: accumulated.length, text: node.textContent });
    accumulated += node.textContent;
  }

  const matchStart = accumulated.indexOf(sentenceText);
  if (matchStart === -1) return;
  const matchEnd = matchStart + sentenceText.length;

  for (const { node, start, text } of nodes) {
    const nodeEnd = start + text.length;
    if (nodeEnd <= matchStart || start >= matchEnd) continue;

    const overlapStart = Math.max(0, matchStart - start);
    const overlapEnd = Math.min(text.length, matchEnd - start);

    const range = document.createRange();
    range.setStart(node, overlapStart);
    range.setEnd(node, overlapEnd);

    const mark = document.createElement("mark");
    mark.className = "vox-sentence-highlight";
    range.surroundContents(mark);
  }
}

function clearSentenceHighlight() {
  document.querySelectorAll(".vox-sentence-highlight").forEach(mark => {
    const parent = mark.parentNode;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    parent.normalize();
  });
}

// --- 6. COMMAND HANDLER ---
function handleCommand(command) {
  showStatus(`Heard: "${command}"`);
  
  // Flag to check if we understood the user.
  // If we understood, we will restart the mic to clear memory.
  let commandUnderstood = false;

  if (matches(command, INTENTS.STOP)) {
    stopReading();
    commandUnderstood = true;
  }
  else if (matches(command, INTENTS.NEXT_PARAGRAPH)) {
    synth.cancel(); 
    currentIndex++; 
    currentSentenceIndex = 0; 
    startReadingBlock(); 
    commandUnderstood = true;
  }
  else if (matches(command, INTENTS.PREV_PARAGRAPH)) {
    synth.cancel(); 
    currentIndex--; 
    currentSentenceIndex = 0; 
    startReadingBlock(); 
    commandUnderstood = true;
  }
  else if (matches(command, INTENTS.NEXT_SENTENCE)) {
    synth.cancel();
    currentSentenceIndex++;
    readCurrentSentence();
    commandUnderstood = true;
  }
  else if (matches(command, INTENTS.REPEAT_SENTENCE)) {
    synth.cancel();
    currentSentenceIndex--;
    if (currentSentenceIndex < 0) {
      // No previous line in this paragraph — go to previous paragraph's last line
      if (currentIndex > 0) {
        currentIndex--;
        const prevElement = elementsList[currentIndex];
        const prevText = prevElement.innerText;
        const prevSentences = prevText.match(/[^.!?]+[.!?]+["']?|[^.!?]+$/g) || [prevText];
        currentSentenceIndex = prevSentences.length - 1;
        startReadingBlock();
      } else {
        // Already at the very beginning of the page
        currentSentenceIndex = 0;
        readCurrentSentence();
      }
    } else {
      readCurrentSentence();
    }
    commandUnderstood = true;
  }
  else if (matches(command, INTENTS.FASTER)) {
    speechRate = Math.min(speechRate + 0.5, 3.5); 
    showStatus(`Speed: ${speechRate}x`);
    if (isReading) { synth.cancel(); readCurrentSentence(); }
    commandUnderstood = true;
  }
  else if (matches(command, INTENTS.SLOWER)) {
    speechRate = Math.max(speechRate - 0.5, 0.5); 
    showStatus(`Speed: ${speechRate}x`);
    if (isReading) { synth.cancel(); readCurrentSentence(); }
    commandUnderstood = true;
  }
  else if (matches(command, INTENTS.START)) {
    if (elementsList.length === 0) scanPage();
    if (currentIndex === 0 && currentSentenceIndex === 0) currentIndex = 0;
    startReadingBlock();
    commandUnderstood = true;
  }

  // --- THE FIX: MEMORY CLEAR ---
  // If we heard a command, stop the mic immediately. 
  // The 'onend' function will restart it fresh instantly.
  // This prevents the "3 command limit" crash.
  if (commandUnderstood && isListening) {
      recognition.stop(); 
  }
}

function matches(command, list) {
  return list.some(phrase => command.includes(phrase));
}

// --- 7. READING ENGINE ---
function startReadingBlock() {
  if (currentIndex < 0) currentIndex = 0;
  if (currentIndex >= elementsList.length) {
    speakFeedback("End of page");
    return;
  }

  isReading = true;
  clearSentenceHighlight();

  currentElement = elementsList[currentIndex];

  updateVisualBadges();
  currentElement.scrollIntoView({ behavior: "smooth", block: "center" });

  const text = currentElement.innerText;
  sentences = text.match(/[^.!?]+[.!?]+["']?|[^.!?]+$/g) || [text];
  
  if (currentSentenceIndex >= sentences.length) currentSentenceIndex = 0;

  readCurrentSentence();
}

function readCurrentSentence() {
  if (!isReading) return;

  if (currentSentenceIndex >= sentences.length) {
    clearSentenceHighlight();
    currentIndex++;
    currentSentenceIndex = 0;
    startReadingBlock();
    return;
  }

  const sentenceText = sentences[currentSentenceIndex];

  highlightSentence(currentElement, sentenceText);

  speak(sentenceText, () => {
    clearSentenceHighlight();
    updateVisualBadges();

    if (!isReading) return;

    currentSentenceIndex++;

    // Pause 1.5 seconds after short lines (less than 10 words)
    const wordCount = sentenceText.trim().split(/\s+/).length;
    if (wordCount < 10) {
      setTimeout(() => {
        if (!isReading) return;
        readCurrentSentence();
      }, 1500);
    } else {
      readCurrentSentence();
    }
  });
}

function stopReading() {
  isReading = false;
  synth.cancel();
  clearSentenceHighlight();
  elementsList.forEach(el => el.classList.remove("vox-current", "vox-next", "vox-prev"));
  btn.style.backgroundColor = "#2563eb"; 
  btn.style.boxShadow = "none";
  showStatus("Paused.");
  
  if (!isListening) startMicSafely();
}

// --- 8. AUDIO & MIC SETUP ---
function speak(text, onEnd) {
  synth.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = speechRate;
  utterance.onend = () => { if (onEnd) onEnd(); };
  synth.speak(utterance);
}

function speakFeedback(text) {
  const u = new SpeechSynthesisUtterance(text);
  synth.speak(u);
}

function handleButtonClick() {
  if (isReading) {
    stopReading();
  } else {
    toggleMic();
  }
}

function startMicSafely() {
  try {
    recognition.start();
  } catch (e) {
    // Already started, ignore
  }
}

function setupRecognition() {
  if (!("webkitSpeechRecognition" in window)) return;
  recognition = new webkitSpeechRecognition();
  // We keep continuous true, but we manually reset it in handleCommand
  recognition.continuous = true; 
  recognition.interimResults = false;
  recognition.lang = "en-US";

  recognition.onstart = () => {
    isListening = true;
    btn.style.backgroundColor = "#ef4444"; 
    btn.style.boxShadow = "0 0 15px #ef4444";
    showStatus("Listening...");
  };

  recognition.onerror = (event) => {
    console.log("Mic Error:", event.error);
    // If we get an error (like no-speech), force a restart
    if (event.error === 'no-speech' || event.error === 'network') {
        recognition.stop();
    }
  };

  recognition.onend = () => {
    // IMPORTANT: This creates the "Infinite Loop"
    // If the mic turns off, we turn it back on immediately.
    isListening = false;
    
    // Only restart if the button is supposed to be Red (Active)
    if (btn.style.backgroundColor === "rgb(239, 68, 68)") { 
        startMicSafely(); 
    } else {
        btn.style.backgroundColor = "#2563eb";
        btn.style.boxShadow = "none";
    }
  };

  recognition.onresult = (event) => {
    // Always take the LATEST result
    const lastResult = event.results[event.results.length - 1];
    const transcript = lastResult[0].transcript.toLowerCase();
    handleCommand(transcript);
  };
}

function toggleMic() {
  if (!recognition) setupRecognition();
  scanPage(); 

  if (isListening) {
    recognition.stop();
    isListening = false;
    btn.style.backgroundColor = "#2563eb";
  } else {
    startMicSafely(); 
    // visual feedback immediately
    btn.style.backgroundColor = "#ef4444"; 
  }
}