/* ==========================================================================
   MicroScope X4 — Hands-Free Bench Voice Q&A (Native Web Speech API)
   Zero CDN dependencies · Push-to-talk Mic + Optional TTS Readback
   ========================================================================== */

(() => {
  'use strict';

  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition || null;

  let recognition = null;
  let isListening = false;
  let speaking = false;
  let speakFallbackTimer = null;

  function isRecognitionSupported() {
    return Boolean(SpeechRec);
  }

  function isTtsSupported() {
    return typeof window.speechSynthesis !== 'undefined';
  }

  function isListeningNow() {
    return isListening;
  }

  function isSpeaking() {
    return speaking;
  }

  function startListening({ onInterim, onFinal, onError, onStateChange, onNoSpeech } = {}) {
    if (!SpeechRec) {
      if (onError) onError('Voice recognition not supported in this browser', 'unsupported');
      return false;
    }

    if (isListening && recognition) {
      stopListening();
      return false;
    }

    recognition = new SpeechRec();
    recognition.lang = navigator.language || 'en-US';
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.continuous = false;

    let finalTranscript = '';
    let hadError = false;

    recognition.onstart = () => {
      isListening = true;
      if (onStateChange) onStateChange(true);
    };

    recognition.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        if (res.isFinal) {
          finalTranscript += res[0].transcript;
        } else {
          interim += res[0].transcript;
        }
      }
      if (onInterim) onInterim((finalTranscript + ' ' + interim).trim());
    };

    recognition.onerror = (event) => {
      isListening = false;
      if (event.error !== 'no-speech') {
        hadError = true;
      }
      if (onStateChange) onStateChange(false);
      if (event.error === 'no-speech') {
        if (onNoSpeech) onNoSpeech();
        return;
      }
      if (event.error !== 'aborted' && onError) {
        onError(`Voice error: ${event.error}`, event.error);
      }
    };

    recognition.onend = () => {
      isListening = false;
      const cleaned = finalTranscript.trim();
      if (cleaned && onFinal) {
        onFinal(cleaned);
      } else if (!cleaned && !hadError && onNoSpeech) {
        onNoSpeech();
      }
      if (onStateChange) onStateChange(false);
    };

    try {
      recognition.start();
      return true;
    } catch {
      isListening = false;
      if (onStateChange) onStateChange(false);
      return false;
    }
  }

  function stopListening() {
    if (recognition) {
      try {
        recognition.stop();
      } catch {
        // Ignore stop errors
      }
    }
    isListening = false;
  }

  function abortListening() {
    if (recognition) {
      try {
        if (typeof recognition.abort === 'function') {
          recognition.abort();
        } else {
          recognition.stop();
        }
      } catch {
        // Ignore abort errors
      }
    }
    isListening = false;
    stopSpeaking();
  }

  function speak(text, opts = {}) {
    const { onStart, onEnd } = opts;
    const cleanText = String(text || '').trim().slice(0, 420);
    if (!isTtsSupported() || !cleanText) {
      speaking = false;
      if (onEnd) onEnd();
      return;
    }
    try {
      clearTimeout(speakFallbackTimer);
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(cleanText);
      utter.rate = 1.05;
      utter.pitch = 1.0;

      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        speaking = false;
        clearTimeout(speakFallbackTimer);
        if (onEnd) onEnd();
      };

      utter.onstart = () => {
        speaking = true;
        if (onStart) onStart();
      };
      utter.onend = done;
      utter.onerror = done;

      speaking = true;
      if (onStart) onStart();
      const fallbackMs = Math.max(4000, Math.min(22000, cleanText.length * 95));
      speakFallbackTimer = setTimeout(done, fallbackMs);
      window.speechSynthesis.speak(utter);
    } catch {
      speaking = false;
      clearTimeout(speakFallbackTimer);
      if (onEnd) onEnd();
    }
  }

  function primeTts(confirmText = '', opts = {}) {
    const clean = String(confirmText || '').trim();
    if (clean) {
      speak(clean, opts);
      return;
    }
    const { onEnd } = opts;
    if (!isTtsSupported()) {
      if (onEnd) onEnd();
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(' ');
      utter.volume = 0;
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        speaking = false;
        if (onEnd) onEnd();
      };
      utter.onend = done;
      utter.onerror = done;
      setTimeout(done, 400);
      window.speechSynthesis.speak(utter);
    } catch {
      if (onEnd) onEnd();
    }
  }

  function stopSpeaking() {
    clearTimeout(speakFallbackTimer);
    speaking = false;
    if (isTtsSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
  }

  window.MicroScopeVoice = {
    isRecognitionSupported,
    isTtsSupported,
    isListeningNow,
    isSpeaking,
    startListening,
    stopListening,
    abortListening,
    speak,
    primeTts,
    stopSpeaking,
  };
})();
