/* ==========================================================================
   MicroScope X4 — Hands-Free Bench Voice Q&A (Native Web Speech API)
   Zero CDN dependencies · Push-to-talk Mic + Optional TTS Readback
   ========================================================================== */

(() => {
  'use strict';

  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition || null;

  let recognition = null;
  let isListening = false;

  function isRecognitionSupported() {
    return Boolean(SpeechRec);
  }

  function isTtsSupported() {
    return typeof window.speechSynthesis !== 'undefined';
  }

  function startListening({ onInterim, onFinal, onError, onStateChange }) {
    if (!SpeechRec) {
      if (onError) onError('Voice recognition not supported in this browser');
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
      if (onStateChange) onStateChange(false);
      if (event.error !== 'aborted' && event.error !== 'no-speech' && onError) {
        onError(`Voice error: ${event.error}`);
      }
    };

    recognition.onend = () => {
      isListening = false;
      if (onStateChange) onStateChange(false);
      const cleaned = finalTranscript.trim();
      if (cleaned && onFinal) {
        onFinal(cleaned);
      }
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

  function speak(text) {
    if (!isTtsSupported() || !text) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(String(text).slice(0, 420));
      utter.rate = 1.05;
      utter.pitch = 1.0;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore synthesis errors
    }
  }

  function stopSpeaking() {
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
    startListening,
    stopListening,
    speak,
    stopSpeaking,
  };
})();
