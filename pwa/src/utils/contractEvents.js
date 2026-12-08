export const CONTRACT_REQUIRED_EVENT = 'wardi:contract-required';

export function notifyContractAcceptanceRequired() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CONTRACT_REQUIRED_EVENT));
  }
}
