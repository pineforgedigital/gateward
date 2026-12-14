"use client";

export interface StripePaymentElement {
  mount(domElement: HTMLElement | string): void;
  unmount(): void;
  destroy(): void;
  on?(event: "ready" | "change", handler: () => void): void;
}

export interface StripeElementsGroup {
  create(
    type: "payment",
    options?: {
      layout?: "tabs" | "accordion";
    },
  ): StripePaymentElement;
}

export interface StripeConfirmResult {
  error?: {
    message?: string;
    type?: string;
    code?: string;
  };
  paymentIntent?: {
    status?: string;
  };
}

export interface StripeV3Instance {
  elements(options: {
    clientSecret: string;
    appearance?: Record<string, unknown>;
  }): StripeElementsGroup;
  confirmPayment(options: {
    elements: StripeElementsGroup;
    confirmParams: {
      return_url: string;
    };
    redirect?: "always" | "if_required";
  }): Promise<StripeConfirmResult>;
}

type StripeConstructor = (publishableKey: string) => StripeV3Instance;

declare global {
  interface Window {
    Stripe?: StripeConstructor;
  }
}

let stripeScriptPromise: Promise<StripeConstructor> | null = null;

/**
 * Loads Stripe.js v3 on demand strictly inside the billing view, preserving the active CSP nonce.
 */
export function loadStripeV3(
  publishableKey: string,
): Promise<StripeV3Instance> {
  if (!publishableKey.trim()) {
    return Promise.reject(
      new Error("Stripe publishable key is not configured."),
    );
  }
  if (typeof window === "undefined") {
    return Promise.reject(
      new Error("Stripe.js can only be loaded inside a browser."),
    );
  }
  if (typeof window.Stripe === "function") {
    return Promise.resolve(window.Stripe(publishableKey));
  }

  if (!stripeScriptPromise) {
    stripeScriptPromise = new Promise<StripeConstructor>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[src="https://js.stripe.com/v3/"]',
      );
      if (existing) {
        if (typeof window.Stripe === "function") {
          resolve(window.Stripe);
          return;
        }
        existing.addEventListener(
          "load",
          () => {
            if (typeof window.Stripe === "function") {
              resolve(window.Stripe);
            } else {
              stripeScriptPromise = null;
              reject(new Error("Stripe.js loaded without global constructor."));
            }
          },
          { once: true },
        );
        existing.addEventListener(
          "error",
          () => {
            stripeScriptPromise = null;
            reject(new Error("Unable to load Stripe payment script."));
          },
          { once: true },
        );
        return;
      }

      const script = document.createElement("script");
      script.src = "https://js.stripe.com/v3/";
      script.async = true;

      const nonceEl = document.querySelector<HTMLScriptElement>("script[nonce]");
      const activeNonce = nonceEl?.nonce || nonceEl?.getAttribute("nonce");
      if (activeNonce) {
        script.setAttribute("nonce", activeNonce);
      }

      script.addEventListener(
        "load",
        () => {
          if (typeof window.Stripe === "function") {
            resolve(window.Stripe);
          } else {
            stripeScriptPromise = null;
            reject(new Error("Stripe.js loaded without global constructor."));
          }
        },
        { once: true },
      );
      script.addEventListener(
        "error",
        () => {
          stripeScriptPromise = null;
          reject(new Error("Unable to load Stripe payment script."));
        },
        { once: true },
      );

      document.head.appendChild(script);
    });
  }

  return stripeScriptPromise.then((ctor) => ctor(publishableKey));
}
