export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.4"
  }
  public: {
    Tables: {
      addresses: {
        Row: {
          address_line: string
          biteship_location_id: string | null
          client_id: string | null
          created_at: string | null
          id: string
          is_default: boolean | null
          label: string | null
          latitude: number | null
          longitude: number | null
          note: string | null
          phone: string
          postal_code: string | null
          recipient_name: string
          user_id: string | null
        }
        Insert: {
          address_line: string
          biteship_location_id?: string | null
          client_id?: string | null
          created_at?: string | null
          id?: string
          is_default?: boolean | null
          label?: string | null
          latitude?: number | null
          longitude?: number | null
          note?: string | null
          phone: string
          postal_code?: string | null
          recipient_name: string
          user_id?: string | null
        }
        Update: {
          address_line?: string
          biteship_location_id?: string | null
          client_id?: string | null
          created_at?: string | null
          id?: string
          is_default?: boolean | null
          label?: string | null
          latitude?: number | null
          longitude?: number | null
          note?: string | null
          phone?: string
          postal_code?: string | null
          recipient_name?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "addresses_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "addresses_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      cart_items: {
        Row: {
          created_at: string | null
          id: string
          quantity: number
          updated_at: string | null
          user_id: string | null
          variant_id: string | null
        }
        Insert: {
          created_at?: string | null
          id?: string
          quantity?: number
          updated_at?: string | null
          user_id?: string | null
          variant_id?: string | null
        }
        Update: {
          created_at?: string | null
          id?: string
          quantity?: number
          updated_at?: string | null
          user_id?: string | null
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "cart_items_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cart_items_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      client_products: {
        Row: {
          client_id: string
          created_at: string
          custom_price: number | null
          id: string
          min_qty: number | null
          product_id: string
        }
        Insert: {
          client_id: string
          created_at?: string
          custom_price?: number | null
          id?: string
          min_qty?: number | null
          product_id: string
        }
        Update: {
          client_id?: string
          created_at?: string
          custom_price?: number | null
          id?: string
          min_qty?: number | null
          product_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_products_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_products_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      clients: {
        Row: {
          company_name: string
          created_at: string
          email: string
          id: string
          is_active: boolean
          name: string
          notes: string | null
        }
        Insert: {
          company_name: string
          created_at?: string
          email: string
          id?: string
          is_active?: boolean
          name: string
          notes?: string | null
        }
        Update: {
          company_name?: string
          created_at?: string
          email?: string
          id?: string
          is_active?: boolean
          name?: string
          notes?: string | null
        }
        Relationships: []
      }
      consultation_bookings: {
        Row: {
          id: string
          user_id: string | null
          name: string
          email: string
          phone: string
          purpose: string
          booking_date: string
          time_slot: string
          status: string
          amount: number
          pivot_payment_session_id: string | null
          pivot_qr_string: string | null
          pivot_qr_url: string | null
          pivot_qr_expires_at: string | null
          pivot_qr_acquirer: string | null
          paid_at: string | null
          manage_token: string
          notes: string | null
          created_at: string
          updated_at: string
          cancelled_at: string | null
        }
        Insert: {
          id?: string
          user_id?: string | null
          name: string
          email: string
          phone: string
          purpose: string
          booking_date: string
          time_slot: string
          status?: string
          amount?: number
          pivot_payment_session_id?: string | null
          pivot_qr_string?: string | null
          pivot_qr_url?: string | null
          pivot_qr_expires_at?: string | null
          pivot_qr_acquirer?: string | null
          paid_at?: string | null
          manage_token?: string
          notes?: string | null
          created_at?: string
          updated_at?: string
          cancelled_at?: string | null
        }
        Update: {
          id?: string
          user_id?: string | null
          name?: string
          email?: string
          phone?: string
          purpose?: string
          booking_date?: string
          time_slot?: string
          status?: string
          amount?: number
          pivot_payment_session_id?: string | null
          pivot_qr_string?: string | null
          pivot_qr_url?: string | null
          pivot_qr_expires_at?: string | null
          pivot_qr_acquirer?: string | null
          paid_at?: string | null
          manage_token?: string
          notes?: string | null
          created_at?: string
          updated_at?: string
          cancelled_at?: string | null
        }
        Relationships: []
      }
      ecom_order_items: {
        Row: {
          id: string
          order_id: string | null
          product_name: string
          quantity: number
          ship_weight_grams: number
          sku: string | null
          subtotal: number
          unit_price: number
          variant_description: string
          variant_id: string | null
        }
        Insert: {
          created_at?: string | null
          id?: string
          order_id?: string | null
          product_name: string
          quantity: number
          ship_weight_grams: number
          sku?: string | null
          subtotal: number
          unit_price: number
          variant_description: string
          variant_id?: string | null
        }
        Update: {
          created_at?: string | null
          id?: string
          order_id?: string | null
          product_name?: string
          quantity?: number
          ship_weight_grams?: number
          sku?: string | null
          subtotal?: number
          unit_price?: number
          variant_description?: string
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ecom_order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "ecom_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ecom_order_items_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      ecom_orders: {
        Row: {
          biteship_draft_id: string | null
          biteship_order_id: string | null
          courier_tracking_id: string | null
          created_at: string | null
          customer_email: string | null
          customer_name: string
          customer_phone: string
          email_sent_at: string | null
          id: string
          idempotency_key: string | null
          jubelio_salesorder_id: number | null
          jubelio_invoice_no: string | null
          notes: string | null
          order_number: string
          paid_at: string | null
          payment_status: string | null
          pivot_payment_session_id: string | null
          pivot_qr_expires_at: string | null
          pivot_qr_acquirer: string | null
          pivot_qr_string: string | null
          pivot_qr_url: string | null
          shipping_address: Json
          shipping_cost: number
          shipping_courier: string | null
          delivery_deferred: boolean
          shipping_subsidy_applied: number
          shipping_etd: string | null
          shipping_service: string | null
          status: string
          subtotal: number
          total: number
          tracking_number: string | null
          updated_at: string | null
          user_id: string | null
          payment_method: string | null // Pivot QRIS (renamed from xendit_payment_method per #170)
        }
        Insert: {
          biteship_draft_id?: string | null
          biteship_order_id?: string | null
          courier_tracking_id?: string | null
          created_at?: string | null
          customer_email?: string | null
          customer_name: string
          customer_phone: string
          email_sent_at?: string | null
          id?: string
          idempotency_key?: string | null
          jubelio_salesorder_id?: number | null
          jubelio_invoice_no?: string | null
          notes?: string | null
          order_number: string
          paid_at?: string | null
          payment_status?: string | null
          pivot_payment_session_id?: string | null
          pivot_qr_expires_at?: string | null
          pivot_qr_acquirer?: string | null
          pivot_qr_string?: string | null
          pivot_qr_url?: string | null
          shipping_address: Json
          shipping_cost?: number
          shipping_courier?: string | null
          delivery_deferred?: boolean
          shipping_subsidy_applied?: number
          shipping_etd?: string | null
          shipping_service?: string | null
          status?: string
          subtotal: number
          total: number
          tracking_number?: string | null
          updated_at?: string | null
          user_id?: string | null
          payment_method?: string | null // Pivot QRIS (renamed from xendit_payment_method per #170)
        }
        Update: {
          biteship_draft_id?: string | null
          biteship_order_id?: string | null
          courier_tracking_id?: string | null
          created_at?: string | null
          customer_email?: string | null
          customer_name?: string
          customer_phone?: string
          email_sent_at?: string | null
          id?: string
          idempotency_key?: string | null
          jubelio_salesorder_id?: number | null
          jubelio_invoice_no?: string | null
          notes?: string | null
          order_number?: string
          paid_at?: string | null
          payment_status?: string | null
          pivot_payment_session_id?: string | null
          pivot_qr_expires_at?: string | null
          pivot_qr_acquirer?: string | null
          pivot_qr_string?: string | null
          pivot_qr_url?: string | null
          shipping_address?: Json
          shipping_cost?: number
          shipping_courier?: string | null
          delivery_deferred?: boolean
          shipping_subsidy_applied?: number
          shipping_etd?: string | null
          shipping_service?: string | null
          status?: string
          subtotal?: number
          total?: number
          tracking_number?: string | null
          updated_at?: string | null
          user_id?: string | null
          payment_method?: string | null // Pivot QRIS (renamed from xendit_payment_method per #170)
        }
        Relationships: [
          {
            foreignKeyName: "ecom_orders_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      ecom_order_biteship_history: {
        Row: {
          biteship_draft_id: string | null
          biteship_order_id: string
          biteship_status: string | null
          created_at: string | null
          id: string
          order_id: string | null
        }
        Insert: {
          biteship_draft_id?: string | null
          biteship_order_id: string
          biteship_status?: string | null
          created_at?: string | null
          id?: string
          order_id?: string | null
        }
        Update: {
          biteship_draft_id?: string | null
          biteship_order_id?: string
          biteship_status?: string | null
          created_at?: string | null
          id?: string
          order_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ecom_order_biteship_history_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "ecom_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      employees: {
        Row: {
          created_at: string
          email: string
          id: string
          name: string
          role: string
          telegram_user_id: number
        }
        Insert: {
          created_at?: string
          email: string
          id?: string
          name: string
          role: string
          telegram_user_id: number
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          name?: string
          role?: string
          telegram_user_id?: number
        }
        Relationships: []
      }
      global_discounts: {
        Row: {
          created_at: string | null
          id: string
          is_active: boolean | null
          name: string
          type: string
          value: number
        }
        Insert: {
          created_at?: string | null
          id?: string
          is_active?: boolean | null
          name: string
          type: string
          value: number
        }
        Update: {
          created_at?: string | null
          id?: string
          is_active?: boolean | null
          name?: string
          type?: string
          value?: number
        }
        Relationships: []
      }
      locations: {
        Row: {
          code: string
          created_at: string | null
          id: string
          is_active: boolean | null
          name: string
          telegram_topic_id: string | null
          wifi_ssid: string | null
        }
        Insert: {
          code: string
          created_at?: string | null
          id?: string
          is_active?: boolean | null
          name: string
          telegram_topic_id?: string | null
          wifi_ssid?: string | null
        }
        Update: {
          code?: string
          created_at?: string | null
          id?: string
          is_active?: boolean | null
          name?: string
          telegram_topic_id?: string | null
          wifi_ssid?: string | null
        }
        Relationships: []
      }
      notification_logs: {
        Row: {
          attempted_at: string
          channel: string
          error: string | null
          id: string
          order_id: string | null
          order_number: string
          status: string
        }
        Insert: {
          attempted_at?: string
          channel?: string
          error?: string | null
          id?: string
          order_id?: string | null
          order_number: string
          status: string
        }
        Update: {
          attempted_at?: string
          channel?: string
          error?: string | null
          id?: string
          order_id?: string | null
          order_number?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_logs_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      order_items: {
        Row: {
          id: string
          order_id: string
          product_id: string
          product_name: string
          quantity: number
          subtotal: number
          unit_price: number
        }
        Insert: {
          id?: string
          order_id: string
          product_id: string
          product_name: string
          quantity: number
          subtotal: number
          unit_price: number
        }
        Update: {
          id?: string
          order_id?: string
          product_id?: string
          product_name?: string
          quantity?: number
          subtotal?: number
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      order_number_sequences: {
        Row: {
          date_key: string
          last_seq: number
        }
        Insert: {
          date_key: string
          last_seq?: number
        }
        Update: {
          date_key?: string
          last_seq?: number
        }
        Relationships: []
      }
      orders: {
        Row: {
          admin_notes: string | null
          client_id: string
          created_at: string
          fulfillment_status: string
          id: string
          notes: string | null
          order_number: string
          payment_status: string
          total_amount: number
          updated_at: string
        }
        Insert: {
          admin_notes?: string | null
          client_id: string
          created_at?: string
          fulfillment_status?: string
          id?: string
          notes?: string | null
          order_number: string
          payment_status?: string
          total_amount: number
          updated_at?: string
        }
        Update: {
          admin_notes?: string | null
          client_id?: string
          created_at?: string
          fulfillment_status?: string
          id?: string
          notes?: string | null
          order_number?: string
          payment_status?: string
          total_amount?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "orders_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      product_discounts: {
        Row: {
          created_at: string | null
          id: string
          is_active: boolean | null
          name: string
          product_id: string
          type: string
          value: number
        }
        Insert: {
          created_at?: string | null
          id?: string
          is_active?: boolean | null
          name: string
          product_id: string
          type: string
          value: number
        }
        Update: {
          created_at?: string | null
          id?: string
          is_active?: boolean | null
          name?: string
          product_id?: string
          type?: string
          value?: number
        }
        Relationships: [
          {
            foreignKeyName: "product_discounts_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      product_option_values: {
        Row: {
          created_at: string | null
          display_order: number | null
          id: string
          option_id: string | null
          value: string
        }
        Insert: {
          created_at?: string | null
          display_order?: number | null
          id?: string
          option_id?: string | null
          value: string
        }
        Update: {
          created_at?: string | null
          display_order?: number | null
          id?: string
          option_id?: string | null
          value?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_option_values_option_id_fkey"
            columns: ["option_id"]
            isOneToOne: false
            referencedRelation: "product_options"
            referencedColumns: ["id"]
          },
        ]
      }
      product_options: {
        Row: {
          created_at: string | null
          display_order: number | null
          id: string
          name: string
          product_id: string | null
        }
        Insert: {
          created_at?: string | null
          display_order?: number | null
          id?: string
          name: string
          product_id?: string | null
        }
        Update: {
          created_at?: string | null
          display_order?: number | null
          id?: string
          name?: string
          product_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_options_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      product_sold_counts: {
        Row: {
          as_of: string
          channel: string
          id: string
          product_id: string
          sold_count: number
        }
        Insert: {
          as_of?: string
          channel: string
          id?: string
          product_id: string
          sold_count?: number
        }
        Update: {
          as_of?: string
          channel?: string
          id?: string
          product_id?: string
          sold_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "product_sold_counts_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      product_variant_option_values: {
        Row: {
          option_value_id: string
          variant_id: string
        }
        Insert: {
          option_value_id: string
          variant_id: string
        }
        Update: {
          option_value_id?: string
          variant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_variant_option_values_option_value_id_fkey"
            columns: ["option_value_id"]
            isOneToOne: false
            referencedRelation: "product_option_values"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_variant_option_values_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      product_variants: {
        Row: {
          compare_at_price: number | null
          created_at: string | null
          id: string
          is_active: boolean | null
          price: number
          product_id: string | null
          ship_weight_grams: number
          sku: string | null
          stock_quantity: number | null
          updated_at: string | null
        }
        Insert: {
          compare_at_price?: number | null
          created_at?: string | null
          id?: string
          is_active?: boolean | null
          price: number
          product_id?: string | null
          ship_weight_grams: number
          sku?: string | null
          stock_quantity?: number | null
          updated_at?: string | null
        }
        Update: {
          compare_at_price?: number | null
          created_at?: string | null
          id?: string
          is_active?: boolean | null
          price?: number
          product_id?: string | null
          ship_weight_grams: number
          sku?: string | null
          stock_quantity?: number | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_variants_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          base_price: number
          // pending regen after agr-ops migration 109 (epic agr-ops#708)
          brew_intents: string[] | null
          category_ids: string[] | null
          created_at: string
          shipping_subsidy: number | null
          delivery_window: string
          description: string | null
          id: string
          image_url: string | null
          images: Json | null
          is_active: boolean
          is_global: boolean
          is_global_discountable: boolean | null
          name: string
          short_description: string | null
          sku: string | null
          slug: string | null
          unit: string
          updated_at: string | null
        }
        Insert: {
          base_price: number
          category_ids?: string[] | null
          created_at?: string
          shipping_subsidy?: number | null
          delivery_window?: string
          description?: string | null
          id?: string
          image_url?: string | null
          images?: Json | null
          is_active?: boolean
          is_global?: boolean
          is_global_discountable?: boolean | null
          name: string
          short_description?: string | null
          sku?: string | null
          slug?: string | null
          unit: string
          updated_at?: string | null
        }
        Update: {
          base_price?: number
          // pending regen after agr-ops migration 109 (epic agr-ops#708)
          brew_intents?: string[] | null
          category_ids?: string[] | null
          created_at?: string
          shipping_subsidy?: number | null
          delivery_window?: string
          description?: string | null
          id?: string
          image_url?: string | null
          images?: Json | null
          is_active?: boolean
          is_global?: boolean
          is_global_discountable?: boolean | null
          name?: string
          short_description?: string | null
          sku?: string | null
          slug?: string | null
          unit?: string
          updated_at?: string | null
        }
        Relationships: []
      }
      shop_settings: {
        // Issue #251: agr-ops migration 094 (shared prod DB, live since
        // v1.81.0) — the storefront checkout reads the singleton's staffed
        // hours. Web never writes it; time columns arrive as "HH:MM:SS"
        // strings from PostgREST.
        Row: {
          id: boolean
          open_hour: string
          close_hour: string
          working_days: number[] | null
          updated_at: string | null
        }
        Insert: {
          id?: boolean
          open_hour?: string
          close_hour?: string
          working_days?: number[] | null
          updated_at?: string | null
        }
        Update: {
          id?: boolean
          open_hour?: string
          close_hour?: string
          working_days?: number[] | null
          updated_at?: string | null
        }
        Relationships: []
      }
      profiles: {
        Row: {
          created_at: string | null
          default_address_id: string | null
          full_name: string | null
          id: string
          phone: string | null
          updated_at: string | null
        }
        Insert: {
          created_at?: string | null
          default_address_id?: string | null
          full_name?: string | null
          id: string
          phone?: string | null
          updated_at?: string | null
        }
        Update: {
          created_at?: string | null
          default_address_id?: string | null
          full_name?: string | null
          id?: string
          phone?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profiles_default_address_id_fkey"
            columns: ["default_address_id"]
            isOneToOne: false
            referencedRelation: "addresses"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      dblink: { Args: { "": string }; Returns: Record<string, unknown>[] }
      dblink_cancel_query: { Args: { "": string }; Returns: string }
      dblink_close: { Args: { "": string }; Returns: string }
      dblink_connect: { Args: { "": string }; Returns: string }
      dblink_connect_u: { Args: { "": string }; Returns: string }
      dblink_current_query: { Args: never; Returns: string }
      dblink_disconnect:
        | { Args: never; Returns: string }
        | { Args: { "": string }; Returns: string }
      dblink_error_message: { Args: { "": string }; Returns: string }
      dblink_exec: { Args: { "": string }; Returns: string }
      dblink_fdw_validator: {
        Args: { catalog: unknown; options: string[] }
        Returns: undefined
      }
      dblink_get_connections: { Args: never; Returns: string[] }
      dblink_get_notify:
        | { Args: { conname: string }; Returns: Record<string, unknown>[] }
        | { Args: never; Returns: Record<string, unknown>[] }
      dblink_get_pkey: {
        Args: { "": string }
        Returns: Database["public"]["CompositeTypes"]["dblink_pkey_results"][]
        SetofOptions: {
          from: "*"
          to: "dblink_pkey_results"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      dblink_get_result: {
        Args: { "": string }
        Returns: Record<string, unknown>[]
      }
      dblink_is_busy: { Args: { "": string }; Returns: number }
      dev_reset_today_attendance: { Args: never; Returns: undefined }
      ecom_decrement_stock: {
        Args: { p_quantity: number; p_variant_id: string }
        Returns: boolean
      }
      ecom_decrement_stock_multi: { Args: { p_items: Json }; Returns: boolean }
      ecom_restore_stock: {
        Args: { p_quantity: number; p_variant_id: string }
        Returns: undefined
      }
      // Issue #220: anon RPC face shipped by agr-ops migration 108 (agroastery-web#220
      // amendment). Typed locally so the web PDP call is strict; the schema itself
      // stays owned by agr-ops (supabase/migrations/README.md).
      product_roast_info: {
        Args: { p_product_id: string }
        Returns: {
          kind: string
          roast_day: string | null
          age_days: number | null
          bean_count: number
          missing: string[] | null
        }[]
      }
      generate_order_number: { Args: never; Returns: string }
      postgres_fdw_disconnect: { Args: { "": string }; Returns: boolean }
      postgres_fdw_disconnect_all: { Args: never; Returns: boolean }
      postgres_fdw_get_connections: {
        Args: never
        Returns: Record<string, unknown>[]
      }
      postgres_fdw_handler: { Args: never; Returns: unknown }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      dblink_pkey_results: {
        position: number | null
        colname: string | null
      }
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
