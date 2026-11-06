ALTER TABLE "products" ADD COLUMN "parcel" text DEFAULT 'small' NOT NULL;
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"ref" text NOT NULL UNIQUE,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"phone" text NOT NULL,
	"address" jsonb NOT NULL,
	"note" text,
	"items" jsonb NOT NULL,
	"subtotal" double precision NOT NULL,
	"shipping" jsonb NOT NULL,
	"total" double precision NOT NULL,
	"status" text DEFAULT 'awaiting-payment' NOT NULL,
	"shipment" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY,
	"value" jsonb NOT NULL
);
