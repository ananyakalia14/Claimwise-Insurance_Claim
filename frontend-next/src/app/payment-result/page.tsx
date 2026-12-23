import { PaymentResult } from "@/components/storefront";
export default async function PaymentResultPage({ searchParams }: { searchParams: Promise<{ orderId?: string }> }) {
  const params = await searchParams;
  return <PaymentResult orderId={params.orderId || ""} />;
}
