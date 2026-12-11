"use client";

import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useState,
  type ComponentPropsWithoutRef,
} from "react";

// Portais de uma experiência em fullscreen precisam ficar dentro do elemento
// promovido à top layer. Fora do provider, o destino continua sendo o body.
const PortalContainerContext = createContext<HTMLElement | null>(null);
export const PortalContainerProvider = PortalContainerContext.Provider;
export const usePortalContainer = () => useContext(PortalContainerContext);

export const PortalScope = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<"div">>(
  function PortalScope(props, ref) {
    const [container, setContainer] = useState<HTMLDivElement | null>(null);
    const definir = useCallback(
      (node: HTMLDivElement | null) => {
        setContainer(node);
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      },
      [ref],
    );
    return (
      <PortalContainerProvider value={container}>
        <div {...props} ref={definir} />
      </PortalContainerProvider>
    );
  },
);
