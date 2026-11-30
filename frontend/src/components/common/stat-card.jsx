import { Card, CardContent } from '@/components/ui/card'
import { motion } from 'framer-motion'

export function StatCard({ label, value, suffix = '', delta }) {
  return (
    <motion.div whileHover={{ y: -3 }} transition={{ duration: 0.2 }}>
      <Card className="stat-card relative overflow-hidden">
        <div className="stat-card-glow pointer-events-none absolute inset-0" />
        <CardContent className="relative space-y-3 pt-5">
          <p className="eyebrow">{label}</p>
          <p className="text-3xl font-semibold tracking-tight text-foreground">
            {value}
            <span className="text-lg text-muted-foreground">{suffix}</span>
          </p>
          <p className="border-t border-border/70 pt-3 text-xs text-muted-foreground">{delta}</p>
        </CardContent>
      </Card>
    </motion.div>
  )
}
