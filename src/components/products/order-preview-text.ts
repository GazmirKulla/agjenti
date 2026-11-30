import type { OrderBlock } from "@/lib/orders/order-preview-load";

/** Why the agent takes no order for the product, in the owner's words. */
export const blockedText: Record<OrderBlock, string> = {
  draft: "Produkti është draft: Agjenti nuk e ofron. Publikoje që ta shesë.",
  information_only: "Ky produkt është vetëm për informim: Agjenti e prezanton, por nuk merr porosi për të.",
  no_price: "Agjenti nuk merr porosi për këtë produkt, sepse nuk ka një çmim të caktuar (nga–deri ose sipas kërkesës) dhe asnjë variant me çmim. Vendos çmimin ose variantet me çmim te «Ndrysho».",
};
