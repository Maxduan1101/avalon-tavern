// Private Docker build only. Its assets neither request audio nor include a voice SDK.
export class GameAudio { dispose(){} unlock(){} update(){} setVoiceActive(){} }
export class VoiceChat { dispose(){} setPolicy(){} updateContext(){} headerButton(){return ""} bind(){} refresh(){} }
export const bindSoundSettings=()=>{};
export const closeSoundSettings=()=>{};
export const soundButton=()=>"";
