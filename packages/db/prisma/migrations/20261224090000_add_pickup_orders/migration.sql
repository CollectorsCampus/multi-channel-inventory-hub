-- CreateTable
CREATE TABLE "pickup_orders" (
    "id" TEXT NOT NULL,
    "source_channel_instance_id" TEXT NOT NULL,
    "shop_channel_instance_id" TEXT NOT NULL,
    "order_number" TEXT NOT NULL,
    "prepaid" BOOLEAN NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'creating',
    "draft_order_id" TEXT,
    "draft_order_name" TEXT,
    "shop_order_id" TEXT,
    "lines" TEXT NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pickup_orders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pickup_orders_shop_channel_instance_id_status_idx" ON "pickup_orders"("shop_channel_instance_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "pickup_orders_source_channel_instance_id_order_number_key" ON "pickup_orders"("source_channel_instance_id", "order_number");

-- AddForeignKey
ALTER TABLE "pickup_orders" ADD CONSTRAINT "pickup_orders_source_channel_instance_id_fkey" FOREIGN KEY ("source_channel_instance_id") REFERENCES "channel_instances"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pickup_orders" ADD CONSTRAINT "pickup_orders_shop_channel_instance_id_fkey" FOREIGN KEY ("shop_channel_instance_id") REFERENCES "channel_instances"("id") ON DELETE CASCADE ON UPDATE CASCADE;

