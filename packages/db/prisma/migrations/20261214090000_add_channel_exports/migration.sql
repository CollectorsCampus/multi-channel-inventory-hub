-- CreateTable
CREATE TABLE "channel_exports" (
    "id" TEXT NOT NULL,
    "channel_instance_id" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "rows" INTEGER NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "compared_at" TIMESTAMP(3),

    CONSTRAINT "channel_exports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "channel_exports_channel_instance_id_received_at_idx" ON "channel_exports"("channel_instance_id", "received_at");

-- AddForeignKey
ALTER TABLE "channel_exports" ADD CONSTRAINT "channel_exports_channel_instance_id_fkey" FOREIGN KEY ("channel_instance_id") REFERENCES "channel_instances"("id") ON DELETE CASCADE ON UPDATE CASCADE;

