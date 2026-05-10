CREATE TABLE "mock_payments" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"tx_signature" text NOT NULL,
	"amount_lamports" bigint NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mock_payments" ADD CONSTRAINT "mock_payments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mock_payments_order_idx" ON "mock_payments" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mock_payments_tx_signature_unique" ON "mock_payments" USING btree ("tx_signature");