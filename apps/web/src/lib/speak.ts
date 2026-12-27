/**
 * Says a line out loud with a voice that is on the device. A voice that needs the network
 * (`localService` false) sends the text to its maker, so without a local one nothing is said.
 */
function localVoice(): SpeechSynthesisVoice | null {
  try {
    const language = navigator.language.slice(0, 2);
    const voices = window.speechSynthesis.getVoices().filter((voice) => voice.localService);
    return (
      voices.find((voice) => voice.default && voice.lang.startsWith("en")) ??
      voices.find((voice) => voice.lang.startsWith("en")) ??
      voices.find((voice) => voice.lang.startsWith(language)) ??
      null
    );
  } catch {
    return null;
  }
}

export function canSpeak(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
}

/** The latest line replaces one that is still being said: it is about the bottle in the hand. */
export function speak(text: string): void {
  if (!canSpeak()) return;
  const voice = localVoice();
  if (!voice) return;
  try {
    const line = new SpeechSynthesisUtterance(text);
    line.voice = voice;
    line.lang = voice.lang;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(line);
  } catch {
    // The line is on screen and in the live region either way.
  }
}
